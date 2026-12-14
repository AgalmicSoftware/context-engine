import path from 'node:path';
import {
  readJsonFile,
  readJsonFileIfExists,
  readTextFile,
  writeJsonFile,
  writeTextFile,
} from './io.mjs';
import { openCheckpoint } from './checkpoint.mjs';
import { renderHtmlReport } from './render-html.mjs';
import { buildContextEnginePolisExport } from './ce-export.mjs';
import { attachAnalysisOverlay, buildSecondPassAnalysisInput } from './analysis-export.mjs';
import {
  DEFAULT_ANSWER_REPEATS,
  DEFAULT_CONCURRENCY,
  DEFAULT_IMPORTANCE_BUDGET,
  DEFAULT_IMPORTANCE_MAX_ALLOCATIONS,
  DEFAULT_IMPORTANCE_REPEATS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_REPEATS,
  HARNESS_VERSION,
  PROVIDERS,
  QUESTION_PROMPT_TEMPLATE_VERSION,
} from './config.mjs';
import {
  limitQuestionBank,
  mergeImportanceRunFiles,
  mergeModelRosters,
  mergeRunsFiles,
  parseInputFileList,
} from './report-inputs.mjs';
import {
  throwIfErrors,
  validateModelRoster,
  validatePersonas,
  validateQuestionBank,
  validateReleaseRunFile,
  validateRunPromptBindings,
  validateRuns,
} from './schema.mjs';
import { runBenchmark } from './runner.mjs';
import {
  runImportanceBenchmark,
  validateImportanceRuns,
  validateImportancePromptBindings,
  validateReleaseImportanceFile,
} from './importance.mjs';
import { buildResultsReport } from './scoring.mjs';
import {
  buildReleaseValidationReceipt,
  hashJson,
  sha256,
} from './provenance.mjs';
import { buildQuestionPrompt } from './normalize.mjs';
import { buildExperimentPlan } from './experiment-plan.mjs';
import { buildContextEngineBenchmarkDataset } from './ce-native-export.mjs';
import { buildReportSnapshot, compareLongitudinalSnapshots } from './longitudinal.mjs';

const usage = `Usage:
  ai-discourse-bench validate --questions <file> --models <file> [--personas <file>]
  ai-discourse-bench plan-run --questions <file> --models <file> [--max-attempts <n>] [--out <file>] [--provider mock|local|openrouter] [--mode self|persona] [--persona <id>] [--personas <file>] [--repeats <n>] [--limit-questions <n>]
  ai-discourse-bench run --questions <file> --models <file> --out <file> [--provider mock|local|openrouter] [--mode self|persona] [--persona <id>] [--personas <file>] [--repeats <n>] [--concurrency <n>] [--max-attempts <n>] [--resume] [--checkpoint <file.jsonl>]
  ai-discourse-bench answer --questions <Results export or question JSON> --models <file[,file...]> --out <file> [--provider mock|local|openrouter] [--repeats <n>] [--concurrency <n>] [--max-attempts <n>] [--seed <text>] [--limit-questions <n>] [--resume] [--checkpoint <file.jsonl>]
  ai-discourse-bench compare-answers --answers <file> --people <Results export> --out <dir> [--groups <file>] [--min-people <n>] [--bootstrap <n>] [--seed <text>]
  ai-discourse-bench run-importance --questions <file> --models <file> --out <file> [--provider mock|local|openrouter] [--budget <credits>] [--max-allocations <n>] [--repeats <n>] [--concurrency <n>] [--max-attempts <n>] [--resume] [--checkpoint <file.jsonl>]
  ai-discourse-bench build-report --questions <file> --models <file[,file...]> --runs <file[,file...]> --out <file> [--importance <file[,file...]>] [--limit-questions <n>] [--release]
  ai-discourse-bench render-report --report <file> --out <file.html> [--analysis <overlay.json>]
  ai-discourse-bench export-ce --report <file> --out <file.json>
  ai-discourse-bench export-ce-native --report <file> --out <file.json>
  ai-discourse-bench snapshot-report --report <file> --out <file.json> [--label <label>]
  ai-discourse-bench compare-snapshots --baseline <file> --current <file> --out <file.json>
  ai-discourse-bench export-analysis-input --report <file> --out <file.json>
  ai-discourse-bench print-prompt [--file <prompt.md>]
`;

const parseArgs = (argv) => {
  const [command, ...rest] = argv;
  const args = { command };
  for (let index = 0; index < rest.length; index += 1) {
    const item = rest[index];
    if (!item.startsWith('--')) {
      throw new Error(`Unexpected positional argument: ${item}\n${usage}`);
    }
    const key = item.slice(2);
    const next = rest[index + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
};

const parsePositiveInt = (value, fallback, label) => {
  const parsed = Number(value || fallback);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return parsed;
};

const readInputs = async (args, { personasOptional = true } = {}) => {
  if (!args.questions) throw new Error(`Missing --questions\n${usage}`);
  if (!args.models) throw new Error(`Missing --models\n${usage}`);
  const fullQuestionBank = await readJsonFile(args.questions);
  const questionBank = limitQuestionBank(fullQuestionBank, args['limit-questions'] || 0);
  const modelPaths = parseInputFileList(args.models);
  const modelRosters = await Promise.all(modelPaths.map((modelPath) => readJsonFile(modelPath)));
  modelRosters.forEach((modelRoster, index) => {
    throwIfErrors(`model roster ${modelPaths[index]}`, validateModelRoster(modelRoster));
  });
  const modelRoster = mergeModelRosters(modelRosters);
  const personasFile = args.personas
    ? await readJsonFile(args.personas)
    : { personas: [] };

  throwIfErrors('question bank', validateQuestionBank(questionBank));
  throwIfErrors('model roster', validateModelRoster(modelRoster));
  if (args.personas || !personasOptional) {
    throwIfErrors('personas', validatePersonas(personasFile));
  }

  return { questionBank, fullQuestionBank, modelRoster, personasFile };
};

const commandValidate = async (args) => {
  await readInputs(args);
  console.log('ai-discourse-bench validation passed');
};

const commandRun = async (args) => {
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const provider = args.provider || '';
  if (provider && !PROVIDERS.includes(provider)) {
    throw new Error(`--provider must be one of ${PROVIDERS.join(', ')}`);
  }
  const mode = args.mode || 'self';
  if (!['self', 'persona'].includes(mode)) {
    throw new Error('--mode must be self or persona');
  }
  const repeats = parsePositiveInt(args.repeats, DEFAULT_REPEATS, '--repeats');
  const concurrency = parsePositiveInt(args.concurrency, DEFAULT_CONCURRENCY, '--concurrency');
  const maxAttempts = parsePositiveInt(args['max-attempts'], DEFAULT_MAX_ATTEMPTS, '--max-attempts');
  const inputs = await readInputs(args, { personasOptional: mode !== 'persona' });
  const checkpointPath = args.checkpoint || `${args.out}.jsonl`;
  const priorOutput = args.resume ? await readJsonFileIfExists(args.out, { runs: [] }) : { runs: [] };
  const { runs: checkpointRuns, write: checkpointWriter } = await openCheckpoint(checkpointPath, { resume: !!args.resume });
  const existingRuns = [...(priorOutput?.runs || []), ...checkpointRuns];
  const result = await runBenchmark({
    ...inputs,
    providerOverride: provider,
    mode,
    personaId: args.persona || '',
    repeats,
    concurrency,
    maxAttempts,
    scheduleSeed: args['schedule-seed'] || '',
    existingRuns,
    onRun: checkpointWriter,
  });
  throwIfErrors('runs', validateRuns(result, {
    modelIds: new Set(inputs.modelRoster.models.map((model) => model.id)),
    questionIds: new Set(inputs.questionBank.questions.map((question) => question.id)),
    benchmarkId: inputs.questionBank.benchmarkId,
    requireRunIds: true,
    requireRepeatIndex: true,
    maxRepeatIndex: repeats,
    requireProvenance: true,
    mode,
    personaId: args.persona || null,
  }));
  await writeJsonFile(args.out, result);
  console.log(`wrote ${result.runs.length} runs to ${args.out} (${result.resumedRuns} resumed; checkpoint ${checkpointPath})`);
};

// Answers any session's questions, every type included, in rows that can be compared with people's answers.
const commandAnswer = async (args) => {
  if (!args.questions) throw new Error(`Missing --questions\n${usage}`);
  if (!args.models) throw new Error(`Missing --models\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const provider = args.provider || '';
  if (provider && !PROVIDERS.includes(provider)) {
    throw new Error(`--provider must be one of ${PROVIDERS.join(', ')}`);
  }
  const repeats = parsePositiveInt(args.repeats, DEFAULT_ANSWER_REPEATS, '--repeats');
  const concurrency = parsePositiveInt(args.concurrency, DEFAULT_CONCURRENCY, '--concurrency');
  const maxAttempts = parsePositiveInt(args['max-attempts'], DEFAULT_MAX_ATTEMPTS, '--max-attempts');
  // Loaded here, not above: these commands use Context Engine's shared answer
  // rules and scorer, so they run only inside the repo; the rest of the folder doesn't.
  const { readQuestionSet, runAnswerSet } = await import('./answer-set.mjs');
  const questionSet = readQuestionSet(await readJsonFile(args.questions));
  if (args['limit-questions']) {
    questionSet.questions = questionSet.questions.slice(0, parsePositiveInt(args['limit-questions'], 1, '--limit-questions'));
  }
  if (!questionSet.questions.length) throw new Error(`${args.questions} has no questions a model can answer.`);
  const modelPaths = parseInputFileList(args.models);
  const modelRosters = await Promise.all(modelPaths.map((modelPath) => readJsonFile(modelPath)));
  modelRosters.forEach((modelRoster, index) => {
    throwIfErrors(`model roster ${modelPaths[index]}`, validateModelRoster(modelRoster));
  });
  const modelRoster = mergeModelRosters(modelRosters);
  const checkpointPath = args.checkpoint || `${args.out}.jsonl`;
  const priorOutput = args.resume ? await readJsonFileIfExists(args.out, { rows: [] }) : { rows: [] };
  const { runs: checkpointRows, write: checkpointWriter } = await openCheckpoint(checkpointPath, { resume: !!args.resume });
  const result = await runAnswerSet({
    questionSet,
    modelRoster,
    providerOverride: provider,
    repeats,
    concurrency,
    maxAttempts,
    seed: args.seed || '',
    existingRows: [...(priorOutput?.rows || []), ...checkpointRows],
    onRow: checkpointWriter,
  });
  await writeJsonFile(args.out, result);
  const skipped = Object.values(questionSet.skipped).reduce((sum, count) => sum + count, 0);
  console.log(
    `wrote ${result.rows.length} answers to ${args.out} (${result.unanswered} unanswered, ${result.resumedRows} resumed` +
      `${skipped ? `, ${skipped} questions skipped` : ''}; checkpoint ${checkpointPath})`,
  );
};

// Compares an answer file with people's answers in a Results export, by group and question type.
const commandCompareAnswers = async (args) => {
  for (const flag of ['answers', 'people', 'out']) {
    if (!args[flag]) throw new Error(`Missing --${flag}\n${usage}`);
  }
  const { compareAnswers, renderComparisonMarkdown } = await import('./answer-comparison.mjs');
  const report = compareAnswers({
    answersFile: await readJsonFile(args.answers),
    resultsExport: await readJsonFile(args.people),
    groups: args.groups ? await readJsonFile(args.groups) : null,
    minPeople: parsePositiveInt(args['min-people'], 5, '--min-people'),
    bootstrapSamples: parsePositiveInt(args.bootstrap, 1000, '--bootstrap'),
    ...(args.seed ? { seed: args.seed } : {}),
  });
  await writeJsonFile(path.join(args.out, 'answer-comparison.json'), report);
  await writeTextFile(path.join(args.out, 'answer-comparison.md'), renderComparisonMarkdown(report));
  console.log(
    `compared ${report.models.length} models with ${report.people} people over ${report.questions.length} questions; wrote ${args.out}`,
  );
};

const commandRunImportance = async (args) => {
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const provider = args.provider || '';
  if (provider && !PROVIDERS.includes(provider)) {
    throw new Error(`--provider must be one of ${PROVIDERS.join(', ')}`);
  }
  const budget = parsePositiveInt(args.budget, DEFAULT_IMPORTANCE_BUDGET, '--budget');
  const maxAllocations = parsePositiveInt(
    args['max-allocations'],
    DEFAULT_IMPORTANCE_MAX_ALLOCATIONS,
    '--max-allocations',
  );
  const repeats = parsePositiveInt(args.repeats, DEFAULT_IMPORTANCE_REPEATS, '--repeats');
  const concurrency = parsePositiveInt(args.concurrency, DEFAULT_CONCURRENCY, '--concurrency');
  const maxAttempts = parsePositiveInt(args['max-attempts'], DEFAULT_MAX_ATTEMPTS, '--max-attempts');
  const inputs = await readInputs(args);
  const checkpointPath = args.checkpoint || `${args.out}.jsonl`;
  const priorOutput = args.resume ? await readJsonFileIfExists(args.out, { runs: [] }) : { runs: [] };
  const { runs: checkpointRuns, write: checkpointWriter } = await openCheckpoint(checkpointPath, { resume: !!args.resume });
  const result = await runImportanceBenchmark({
    questionBank: inputs.questionBank,
    modelRoster: inputs.modelRoster,
    providerOverride: provider,
    budget,
    maxAllocations,
    repeats,
    concurrency,
    maxAttempts,
    existingRuns: [...(priorOutput?.runs || []), ...checkpointRuns],
    onRun: checkpointWriter,
  });
  throwIfErrors('importance runs', validateImportanceRuns(result, {
    modelIds: new Set(inputs.modelRoster.models.map((model) => model.id)),
    questionIds: new Set(inputs.questionBank.questions.map((question) => question.id)),
    benchmarkId: inputs.questionBank.benchmarkId,
  }));
  await writeJsonFile(args.out, result);
  console.log(`wrote ${result.runs.length} quadratic-importance runs to ${args.out} (${result.resumedRuns} resumed; checkpoint ${checkpointPath})`);
};

const commandPlanRun = async (args) => {
  const provider = args.provider || '';
  if (provider && !PROVIDERS.includes(provider)) {
    throw new Error(`--provider must be one of ${PROVIDERS.join(', ')}`);
  }
  const mode = args.mode || 'self';
  if (!['self', 'persona'].includes(mode)) throw new Error('--mode must be self or persona');
  const repeats = parsePositiveInt(args.repeats, DEFAULT_REPEATS, '--repeats');
  const inputs = await readInputs(args, { personasOptional: mode !== 'persona' });
  const persona = mode === 'persona'
    ? inputs.personasFile.personas.find((entry) => entry.id === args.persona)
    : null;
  if (mode === 'persona' && !persona) throw new Error(`Persona ${args.persona || '(missing)'} was not found.`);
  const plan = buildExperimentPlan({
    maxAttempts: parsePositiveInt(args['max-attempts'], DEFAULT_MAX_ATTEMPTS, '--max-attempts'),
    questionBank: inputs.questionBank,
    modelRoster: inputs.modelRoster,
    mode,
    persona,
    providerOverride: provider,
    repeats,
  });
  if (args.out) {
    await writeJsonFile(args.out, plan);
    console.log(`wrote experiment plan to ${args.out}`);
  } else {
    console.log(JSON.stringify(plan, null, 2));
  }
};

const commandBuildReport = async (args) => {
  if (!args.runs) throw new Error(`Missing --runs\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  if (args.release && args['limit-questions']) {
    throw new Error('--release cannot be combined with --limit-questions');
  }
  const { questionBank, fullQuestionBank, modelRoster } = await readInputs(args);
  const runPaths = parseInputFileList(args.runs);
  const runsFiles = await Promise.all(runPaths.map((runPath) => readJsonFile(runPath)));
  const scheduleSeeds = [...new Set(runsFiles.map(file => file?.manifest?.scheduleSeed ?? null))];
  const scheduleWarning = scheduleSeeds.length > 1
    ? `Run files use different scheduleSeed values: ${scheduleSeeds.map(seed => JSON.stringify(seed)).join(', ')}. Release reports require one seed.`
    : '';
  if (scheduleWarning) {
    if (args.release) throw new Error(scheduleWarning);
    console.warn(`Warning: ${scheduleWarning}`);
  }
  if (args.release) {
    runsFiles.forEach((runsFile, index) => {
      throwIfErrors(`release run file ${runPaths[index]}`, validateReleaseRunFile(runsFile, {
        questionBankHash: hashJson(questionBank),
        requiredRepeats: questionBank.runPlan?.repeatsPerPolarity,
        questionCount: questionBank.questions?.length,
        selectedModelsById: new Map(modelRoster.models.map((model) => [model.id, model])),
        questionBank,
        expectedHarnessVersion: HARNESS_VERSION,
        expectedPromptTemplateVersion: QUESTION_PROMPT_TEMPLATE_VERSION,
        expectedPromptTemplateHash: sha256(buildQuestionPrompt.toString()),
      }));
    });
  } else {
    runsFiles.forEach((runsFile, index) => {
      throwIfErrors(`preview run file ${runPaths[index]}`, validateRunPromptBindings(runsFile, { questionBank }));
    });
  }
  const runsFile = mergeRunsFiles(runsFiles);
  throwIfErrors('runs', validateRuns(runsFile, {
    modelIds: new Set(modelRoster.models.map((model) => model.id)),
    questionIds: new Set(questionBank.questions.map((question) => question.id)),
    benchmarkId: questionBank.benchmarkId,
    requireRunIds: Boolean(args.release),
    requireRepeatIndex: Boolean(args.release),
    maxRepeatIndex: args.release ? questionBank.runPlan?.repeatsPerPolarity : null,
    requireProvenance: Boolean(args.release),
    mode: runsFile.mode || 'self',
    personaId: runsFile.personaId || null,
  }));
  let importanceFile = null;
  let importanceFiles = [];
  if (args.importance) {
    const importancePaths = parseInputFileList(args.importance);
    importanceFiles = await Promise.all(importancePaths.map((importancePath) => readJsonFile(importancePath)));
    if (args.release) {
      importanceFiles.forEach((file, index) => {
        const manifestModelIds = new Set((file.manifest?.models || []).map((model) => model.id));
        const releaseRoster = {
          ...modelRoster,
          models: modelRoster.models.filter((model) => manifestModelIds.has(model.id)),
        };
        throwIfErrors(`release importance file ${importancePaths[index]}`, validateReleaseImportanceFile(file, {
          questionBank,
          modelRoster: releaseRoster,
          requiredRepeats: Number(
            questionBank.runPlan?.importanceRepeats ?? DEFAULT_IMPORTANCE_REPEATS,
          ),
        }));
      });
    }
    importanceFiles.forEach((file, index) => {
      throwIfErrors(`importance file ${importancePaths[index]}`, validateImportancePromptBindings(file, { questionBank: fullQuestionBank }));
    });
    importanceFile = mergeImportanceRunFiles(importanceFiles);
    throwIfErrors('importance runs', validateImportanceRuns(importanceFile, {
      modelIds: new Set(modelRoster.models.map((model) => model.id)),
      questionIds: new Set(fullQuestionBank.questions.map((question) => question.id)),
      benchmarkId: questionBank.benchmarkId,
    }));
  }
  const limitedImportance = importanceFile && questionBank.questions.length < fullQuestionBank.questions.length;
  const report = buildResultsReport({ questionBank, modelRoster, runsFile, importanceFile: limitedImportance ? null : importanceFile });
  if (limitedImportance) {
    report.integrity.warnings.unshift('Importance omitted from this question-limited preview: allocations are bound to the full question bank.');
    report.integrity.releaseReady = false;
    report.status = 'preview';
  }
  if (scheduleWarning) {
    report.integrity.warnings.unshift(scheduleWarning);
    report.integrity.releaseReady = false;
    report.status = 'preview';
  }
  if (args.release && !report.integrity.releaseReady) {
    throw new Error(`release report integrity failed:\n- ${report.integrity.warnings.join('\n- ')}`);
  }
  if (args.release) {
    report.releaseValidationReceipt = buildReleaseValidationReceipt({
      report,
      questionBank,
      modelRoster,
      runsFiles,
      importanceFiles,
    });
  }
  await writeJsonFile(args.out, report);
  console.log(`wrote report to ${args.out}`);
};

const commandPrintPrompt = async (args) => {
  const promptFile = args.file || new URL('../prompts/question-bank-generator.md', import.meta.url).pathname;
  console.log(await readTextFile(promptFile));
};

const commandRenderReport = async (args) => {
  if (!args.report) throw new Error(`Missing --report\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const report = args.analysis
    ? attachAnalysisOverlay(await readJsonFile(args.report), await readJsonFile(args.analysis))
    : await readJsonFile(args.report);
  await writeTextFile(args.out, renderHtmlReport(report));
  console.log(`wrote HTML report to ${args.out}`);
};

const commandExportCe = async (args) => {
  if (!args.report) throw new Error(`Missing --report\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const report = await readJsonFile(args.report);
  await writeJsonFile(args.out, buildContextEnginePolisExport(report));
  console.log(`wrote Context Engine Polis export to ${args.out}`);
};

const commandExportAnalysisInput = async (args) => {
  if (!args.report) throw new Error(`Missing --report\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const report = await readJsonFile(args.report);
  await writeJsonFile(args.out, buildSecondPassAnalysisInput(report));
  console.log(`wrote AI analysis input to ${args.out}`);
};

const commandExportCeNative = async (args) => {
  if (!args.report) throw new Error(`Missing --report\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  await writeJsonFile(args.out, buildContextEngineBenchmarkDataset(await readJsonFile(args.report)));
  console.log(`wrote native Context Engine benchmark dataset to ${args.out}`);
};

const commandSnapshotReport = async (args) => {
  if (!args.report) throw new Error(`Missing --report\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  await writeJsonFile(args.out, buildReportSnapshot(await readJsonFile(args.report), { label: args.label || '' }));
  console.log(`wrote longitudinal snapshot to ${args.out}`);
};

const commandCompareSnapshots = async (args) => {
  if (!args.baseline) throw new Error(`Missing --baseline\n${usage}`);
  if (!args.current) throw new Error(`Missing --current\n${usage}`);
  if (!args.out) throw new Error(`Missing --out\n${usage}`);
  const [baseline, current] = await Promise.all([readJsonFile(args.baseline), readJsonFile(args.current)]);
  await writeJsonFile(args.out, compareLongitudinalSnapshots(baseline, current));
  console.log(`wrote longitudinal comparison to ${args.out}`);
};

export const runCli = async (argv) => {
  const args = parseArgs(argv);
  switch (args.command) {
    case 'validate':
      return commandValidate(args);
    case 'run':
      return commandRun(args);
    case 'answer':
      return commandAnswer(args);
    case 'compare-answers':
      return commandCompareAnswers(args);
    case 'run-importance':
      return commandRunImportance(args);
    case 'plan-run':
      return commandPlanRun(args);
    case 'build-report':
      return commandBuildReport(args);
    case 'render-report':
      return commandRenderReport(args);
    case 'export-ce':
      return commandExportCe(args);
    case 'export-ce-native':
      return commandExportCeNative(args);
    case 'snapshot-report':
      return commandSnapshotReport(args);
    case 'compare-snapshots':
      return commandCompareSnapshots(args);
    case 'export-analysis-input':
      return commandExportAnalysisInput(args);
    case 'print-prompt':
      return commandPrintPrompt(args);
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(usage);
      return undefined;
    default:
      throw new Error(`Unknown command: ${args.command}\n${usage}`);
  }
};
