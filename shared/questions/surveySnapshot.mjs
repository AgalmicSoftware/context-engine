// The web client and terminal write the same survey pointer. Keep the final
// uploaded rows intact, including encrypted fields and any future metadata.
const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const rowId = row => isRecord(row) && typeof row.questionID === 'string' && row.questionID.trim().toLowerCase();

export function mergeSurveySnapshot(stored, submitted, changed, messages = {}) {
  if (stored !== null && (!isRecord(stored) || !Array.isArray(stored.responses))) {
    throw new Error(messages.incomplete || 'Incomplete survey snapshot');
  }
  const rows = new Map();
  for (const row of stored?.responses || []) {
    const id = rowId(row);
    if (!id) throw new Error(messages.invalid || 'Invalid stored survey answer');
    if (rows.has(id)) throw new Error(messages.duplicate || 'Duplicate stored survey answer');
    rows.set(id, row);
  }
  for (const row of changed) {
    const id = rowId(row);
    if (!id) throw new Error(messages.missing || 'Missing answer ID');
    rows.set(id, row);
  }
  return { ...stored, ...submitted, responses: [...rows.values()] };
}

// Older terminal writes named only the questions in the last batch. Read
// the survey's other questions too, since a previous full snapshot may have
// been replaced. Null means unanswered only for those additional questions.
export async function recoverTerminalSnapshot(stored, changed, { readSurvey, readAnswer }) {
  if (stored?.source !== 'contextEngine-cc' || 'responses' in stored || !Array.isArray(stored.questionIds)) {
    return stored;
  }
  const idOf = id => {
    if (typeof id !== 'string' || !/^0x[0-9a-f]{64}$/i.test(id) || /^0x0{64}$/i.test(id)) {
      throw new Error('Invalid legacy survey question ID');
    }
    return id.toLowerCase();
  };
  const listed = new Set(stored.questionIds.map(idOf));
  if (!listed.size || listed.size !== stored.questionIds.length ||
      (stored.responseCount != null && stored.responseCount !== listed.size)) {
    throw new Error('Incomplete terminal survey question list');
  }
  const survey = await readSurvey();
  if (!Array.isArray(survey?.questionIDs)) throw new Error('Missing survey question list');
  const ids = [...new Set([...survey.questionIDs.map(idOf), ...listed])];
  const replacements = new Map(changed.map(row => [rowId(row), row]));
  const responses = [];
  for (let start = 0; start < ids.length; start += 4) {
    const page = await Promise.all(ids.slice(start, start + 4).map(async id => {
      const row = replacements.get(id) || await readAnswer(id);
      if (row === null && !listed.has(id)) return null;
      if (rowId(row) !== id) throw new Error('Missing or mismatched survey answer');
      return row;
    }));
    responses.push(...page.filter(Boolean));
  }
  return { responses };
}
