import { useState } from 'react';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faAward,
  faRobot,
  faMountain,
  faBrain,
  faBuilding,
  faChalkboardTeacher,
  faCity,
  faUsers,
} from '@fortawesome/free-solid-svg-icons';
import styles from './AboutPage.module.scss';
import cipPhoto from '../../assets/img/cip_photo.png';
import polisLogo from '../../assets/img/polis_logo.png';
import rxcLogo from '../../assets/img/rxc_logo.png';
import foresightLogo from '../../assets/img/about/foresight-logo.svg';
import eddyLogo from '../../assets/img/about/eddy-network.png';
import edgePatagoniaLogo from '../../assets/img/about/edge-patagonia-logo.svg';
import {
  derivePrimarySessionSlugFromList,
  readStoredGlobalSessionSelection,
} from '../../utilities/session/globalSessionState.js';
import { buildPublicRoute } from '../MainSite/urlUtils.js';
import { tr } from '../../utilities/i18n/translate';

type RecognitionLink = {
  url: string;
  text: string;
};

export type RecognitionGroup = {
  name: string;
  description: string;
  relationship: string;
  links: RecognitionLink[];
  logo?: string;
  itemClassName?: string;
  logoClassName?: string;
  image?: string;
};

type RoadmapSection = {
  category: string;
  items: {
    status: 'complete' | 'in-progress' | 'planned';
    text: string;
    link?: { to: string; text: string };
  }[];
};

export const RECOGNITION_GROUPS: RecognitionGroup[] = [
  {
    name: 'Ethereum',
    logo: 'https://ethereum.org/images/assets/eth-diamond-glyph.png',
    itemClassName: 'recognitionItemEthereum',
    logoClassName: 'recognitionLogoEthereum',
    description: tr(
      'Ethereum is an open, decentralized network for running smart contracts and applications. Its shared infrastructure lets people coordinate and maintain public records without relying on a single operator.',
    ),
    relationship: tr(
      'Context Engine uses Ethereum-compatible accounts and contracts for decentralized sessions, SBT group membership, and on-chain session records. Group credentials can also control access to gated content, with passkey sign-on making accounts easier to use.',
    ),
    links: [
      { url: 'https://ethereum.org/', text: 'Ethereum.org' }, // i18n-ignore: site name
      { url: 'https://ethereum.org/en/what-is-ethereum/', text: tr('What is Ethereum?') },
    ],
  },
  {
    name: 'RadicalxChange',
    logo: rxcLogo,
    itemClassName: 'recognitionItemRadicalxchange',
    logoClassName: 'recognitionLogoRxc',
    description: tr(
      'RadicalxChange is a movement exploring how democratic institutions, markets, and technology can better reflect our social relationships. Its work develops ideas for plural governance, shared ownership, and collective decision-making.',
    ),
    relationship: tr(
      'Context Engine draws on these ideas through community-issued SBT credentials and group deliberation. Its broader direction is for groups to retain ownership of the preference data and value they create.',
    ),
    links: [
      { url: 'https://www.radicalxchange.org/', text: tr('Official Website') },
      { url: 'https://twitter.com/RadxChange', text: 'Twitter / X' }, // i18n-ignore: brand name
    ],
  },
  {
    name: 'Pol.is',
    logo: polisLogo,
    itemClassName: 'recognitionItemPolis',
    logoClassName: 'recognitionLogoPolis',
    description: tr(
      'Pol.is is an open-source tool for gathering opinions and identifying patterns of agreement across large groups. Participants submit statements and respond to others, helping surface shared ground as well as persistent differences.',
    ),
    relationship: tr(
      'Context Engine builds on this approach to large-group deliberation with more question types, optional privacy, AI-assisted interviews and analysis, and permanent public storage in decentralized mode.',
    ),
    links: [{ url: 'https://pol.is/', text: tr('Official Website') }],
  },
  {
    name: 'Collective Intelligence Project', // i18n-ignore: organization name; its slug is a test id
    logo: 'https://images.squarespace-cdn.com/content/v1/631d02b2dfa9482a32db47ec/250a39fb-f2d0-432e-8784-4d2113ba8ae6/favicon.ico?format=100w',
    itemClassName: 'recognitionItemCip',
    logoClassName: 'recognitionLogoCip',
    image: cipPhoto,
    description: tr(
      'The Collective Intelligence Project studies and builds ways for people to make decisions together about transformative technology. Its work brings public input and democratic participation into the development and governance of AI.',
    ),
    relationship: tr(
      'Context Engine shares this focus on collective intelligence through tools for large-group deliberation and coordination. Its sessions help groups express preferences and compare perspectives on complex decisions, including the AI transition.',
    ),
    links: [{ url: 'https://cip.org/', text: tr('CIP Website') }],
  },
  {
    name: 'Edge City', // i18n-ignore: organization name; its slug is a test id
    logo: 'https://cdn.prod.website-files.com/65b2cb5abdecf7cd7747e170/65d5ef08c6a2bf96d1f60a27_favicon.png',
    itemClassName: 'recognitionItemEdgePatagonia',
    logoClassName: 'recognitionLogoEdge',
    description: tr(
      'Edge City brings people together in pop-up communities to experiment with technology, culture, and new ways of living and working. Its residencies create space for participants to build and test ideas together.',
    ),
    relationship: tr(
      'Context Engine was advanced and tested during the d/acc residency at Edge City Patagonia (Sponsored by Protocol Labs).',
    ),
    links: [
      { url: 'https://www.edgecity.live/patagonia', text: 'Edge City' }, // i18n-ignore: organization name
      {
        url: 'https://www.edgecity.live/blog/the-d-acc-residency-at-edge-city-patagonia-2025',
        text: tr('Residency blog post'),
      },
    ],
  },
];

type PracticeEntry = {
  id: string;
  title: string;
  url: string;
  // Organisations the title names, each linked to its own page in place of the one title link. Their names stay
  // the same in every language, so they are found in the translated title.
  titleLinks?: RecognitionLink[];
  links?: RecognitionLink[];
  description: string;
  icon: IconDefinition;
  image?: string;
  partnerImage?: string;
  wordmark?: 'light' | 'dark';
  /** A pale square logo, which needs the dark backing a dark wordmark gets. */
  paleLogo?: boolean;
  photo?: boolean;
};

export const PRACTICE_ENTRIES: PracticeEntry[] = [
  {
    id: 'rxc-salon',
    title: tr('Reverse Alignment salon · RadicalxChange 2026'),
    url: 'https://www.radicalxchange.org/updates/blog/a-call-for-civic-tech-stewards/',
    description: tr(
      'RadicalxChange hosted its second Reverse Alignment salon, on democracy and AI, with Context Engine in November 2026. Participants answered by AI voice interview or in writing, recorded their breakout rooms, and compared where they agreed and disagreed.',
    ),
    icon: faUsers,
    image: rxcLogo,
    paleLogo: true,
  },
  {
    id: 'cosmos-fire',
    title: tr('Cosmos × FIRE grants'),
    url: 'https://blog.cosmos-institute.org/p/announcing-80-new-cosmos-grantees',
    titleLinks: [
      // i18n-ignore: organization name
      { url: 'https://blog.cosmos-institute.org/p/announcing-80-new-cosmos-grantees', text: 'Cosmos' },
      {
        url: 'https://www.fire.org/news/fire-and-cosmos-institute-launch-1-million-grant-program-ai-advances-truth-seeking',
        text: 'FIRE', // i18n-ignore: organization name
      },
    ],
    description: tr(
      'Context Engine was selected for a Cosmos × FIRE AI for Truth-Seeking grant in September 2026, for group deliberation research testing how faithfully AI agents represent the people they act for.',
    ),
    icon: faAward,
    image: 'https://www.cosmos-institute.org/media/logo.svg',
    partnerImage: 'https://cosmosaccessmemory.b-cdn.net/1777891088662-oaript.png',
  },
  {
    id: 'foresight',
    title: tr('Foresight Institute grant · 2026'),
    url: 'https://foresight.org/grants/ai-science-safety-nodes-rfp/',
    description: tr(
      'Context Engine received a grant through Foresight Institute’s AI for Science & Safety Nodes program in 2026. The project studies AI opinions and framing sensitivity, comparing model responses with human perspectives through an open benchmark.',
    ),
    icon: faAward,
    image: foresightLogo,
    wordmark: 'light',
  },
  {
    id: 'agent-village',
    title: 'Agent Village 2026', // i18n-ignore: event name
    url: '/posts/agent-village-wrapped-2026',
    description: tr(
      'Context Engine powered Agent Village Wrapped at Edge Esmeralda 2026, comparing personal agents’ predicted answers with their users’ actual responses. The project write-up reports what the experiment revealed about agent representation.',
    ),
    icon: faRobot,
    image: buildPublicRoute('/posts/agent-village-wrapped/attachments/header.jpg'),
    photo: true,
  },
  {
    id: 'eddy',
    title: tr('EDDY 2026 demo'),
    url: 'https://www.eddy-network.eu/in-person-events/eddy-2026-vienna/program',
    description: tr(
      'Context Engine was selected for the EDDY 2026 demo program in Vienna, presenting its open-source tools for deliberation and negotiation in large groups.',
    ),
    icon: faChalkboardTeacher,
    image: eddyLogo,
  },
  {
    id: 'patagonia',
    title: tr('d/acc residency · Edge Patagonia 2025'),
    url: 'https://www.edgecity.live/blog/the-d-acc-residency-at-edge-city-patagonia-2025',
    description: tr(
      'Context Engine was advanced and tested during Edge City’s d/acc residency in Patagonia, sponsored by Protocol Labs.',
    ),
    icon: faMountain,
    image: edgePatagoniaLogo,
    wordmark: 'dark',
  },
];

const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The title, translated, with each organisation it names linked to its own page.
export const PracticeTitle = ({ title, links }: { title: string; links: RecognitionLink[] }) => {
  const urls = new Map(links.map((link) => [link.text, link.url]));
  const names = new RegExp(`(${links.map((link) => escapePattern(link.text)).join('|')})`);
  return (
    <>
      {title.split(names).map((part, index) =>
        urls.has(part) ? (
          <a href={urls.get(part)} target="_blank" rel="noopener noreferrer" key={index}>
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
};

export const PracticeVisual = ({ entry }: { entry: PracticeEntry }) => {
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <span
      className={[
        styles.practiceVisual,
        entry.photo ? styles.practicePhoto : '',
        entry.partnerImage && !imageFailed ? styles.practicePartnerLogos : '',
        entry.wordmark && !imageFailed ? styles.practiceWordmark : '',
        (entry.wordmark === 'dark' || entry.paleLogo) && !imageFailed ? styles.practiceWordmarkDark : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-hidden="true"
    >
      {entry.image && !imageFailed ? (
        <>
          <img src={entry.image} alt="" loading="lazy" onError={() => setImageFailed(true)} />
          {entry.partnerImage && (
            <img src={entry.partnerImage} alt="" loading="lazy" onError={() => setImageFailed(true)} />
          )}
        </>
      ) : (
        <FontAwesomeIcon icon={entry.icon} />
      )}
    </span>
  );
};

export const ROADMAP_SECTIONS: RoadmapSection[] = [
  {
    category: tr('Current Foundations'),
    items: [
      {
        status: 'complete',
        text: tr(
          'Create sessions with questions, responses, documents, access gates, and configuration from the web app.',
        ),
      },
      {
        status: 'complete',
        text: tr(
          'Run binary, rating, multiple-choice, quadratic allocation, and freeform questions with conviction weighting and comments.',
        ),
      },
      {
        status: 'complete',
        text: tr(
          'Use Worker Groups or Soulbound Token groups for gated participation and encrypted fields, and Soulbound Token groups for sponsored RPC, AI, gas, Arweave, and Lit resources.',
        ),
      },
      {
        status: 'complete',
        text: tr(
          'Persist responses and documents in Cloudflare or on Arweave, with report views, exports, and address-based comparison tools.',
        ),
      },
      {
        status: 'complete',
        text: tr(
          'Generate questions, transcribe input, summarize clusters, analyze results, and compare positions across wallets.',
        ),
      },
      {
        status: 'complete',
        text: tr('Explore shipped demo sessions and reusable AI discourse corpus data from the app and repository.'),
      },
      {
        status: 'complete',
        text: tr(
          'Take part through an AI agent: an MCP server and a scoped HTTP API let an agent join a session as its own participant, and an agent given a public session’s link can draft answers for a person to review.',
        ),
      },
      {
        status: 'complete',
        text: tr(
          'Answer by talking: a voice interviewer asks the questions and drafts answers you review before submitting.',
        ),
      },
      {
        status: 'complete',
        text: tr('Read results as a report, a debate atlas and a risk matrix, and ask a Session Agent about them.'),
      },
      {
        status: 'complete',
        text: tr(
          'Run a session from a Session Worker on Cloudflare: one-page setup, passkey sign-in, groups joined by link or code, user-names and backups.',
        ),
      },
      {
        status: 'complete',
        text: tr('Record a breakout discussion on one phone and turn it into draft questions and context.'),
      },
    ],
  },
  {
    category: tr('Privacy, Credentials, and Safety'),
    items: [
      {
        status: 'planned',
        text: tr(
          'Stronger privacy with unlinkable per-response and per-SBT accounts, ZK/FHE aggregation, and proofs on encrypted responses.',
        ),
      },
      {
        status: 'planned',
        text: tr('zkTLS group formation for privacy-preserving groups based on verifiable attributes.'),
      },
      {
        status: 'planned',
        text: tr('AI whistleblowing toolkit with affiliation proofs, encrypted claims, and conditional timelocks.'),
      },
      {
        status: 'planned',
        text: tr('Post-quantum cryptography as relevant libraries and standards mature.'),
      },
    ],
  },
  {
    category: tr('Deployment and Resilience'),
    items: [
      {
        status: 'planned',
        text: tr('Walkaway resilience through ENS-hosted frontends and stronger decentralized service options.'),
      },
      {
        status: 'in-progress',
        text: tr(
          'More storage options, including IPFS for larger or ephemeral files and configurable centralized storage.',
        ),
      },
      {
        status: 'in-progress',
        text: tr('Turnkey deployment bundles for Arweave, Lit, EVM gas, and AI API access.'),
      },
    ],
  },
  {
    category: tr('Interfaces and Inputs'),
    items: [
      {
        status: 'in-progress',
        text: tr('Agent-first UX so people can point an assistant at a session and interact through natural language.'),
      },
      {
        status: 'in-progress',
        text: tr('Voice-only mode for multilingual interaction through spoken commands.'),
      },
      {
        status: 'in-progress',
        text: tr('Better document and context integration with knowledge maps and richer debate-tree flows.'),
      },
    ],
  },
  {
    category: tr('Preference Data and Models'),
    items: [
      {
        status: 'planned',
        text: tr(
          'Group-representative AI models that can represent preferences, earn from approved invocations, and sell revocable future access.',
        ),
      },
      {
        status: 'planned',
        text: tr('Preference weighting for questions, priorities, and representative figures in automated debate.'),
      },
    ],
  },
  {
    category: tr('Deliberation and Negotiation'),
    items: [
      {
        status: 'planned',
        text: tr('Group prompting and backcasting from result clusters into scenarios to aim for or avoid.'),
      },
      {
        status: 'planned',
        text: tr('Agent-to-agent negotiation tooling for multi-step processes involving private information.'),
      },
    ],
  },
];

export const USE_CASES = [
  {
    slug: 'ai-discourse',
    label: tr('For AI Discourse'),
    icon: faBrain,
    tone: 'mint',
    problemTitle: tr('Low-Dimensional Debate'),
    problem: tr(
      'Public AI discourse gets flattened into slogans like "accelerate" vs. "pause," while harder questions on labor, surveillance, liability, and public goods stay under-specified.',
    ),
    solutionTitle: tr('Durable Public Map'),
    detail: tr(
      'Create a structured public map of AI questions, preferences, and predictions in durable form so disagreement stays legible over time.',
    ),
  },
  {
    slug: 'corporate',
    label: tr('For Companies'),
    icon: faBuilding,
    tone: 'blue',
    problemTitle: tr('Lost Decision Context'),
    problem: tr(
      'Organizations often preserve decisions without preserving the assumptions, tradeoffs, and confidence behind them.',
    ),
    solutionTitle: tr('Private Forecasting'),
    detail: tr(
      'Record predictions, assumptions, and confidence before outcomes are known, with timestamped entries that can remain encrypted until revealed or proven privately (and in the future, evaluated while still encrypted).',
    ),
  },
  {
    slug: 'cities',
    label: tr('For Cities'),
    icon: faCity,
    tone: 'orange',
    problemTitle: tr('Shallow Civic Input'),
    problem: tr('Polls and hearings rarely capture the texture of public disagreement on complex civic questions.'),
    solutionTitle: tr('Standing Public Record'),
    detail: tr(
      'Gather input that is more nuanced than a poll and more durable than a hearing, with responses that can be filtered across constituencies.',
    ),
  },
  {
    slug: 'conferences',
    label: tr('For Events'),
    icon: faChalkboardTeacher,
    tone: 'pink',
    problemTitle: tr('Signal That Vanishes'),
    problem: tr('High-bandwidth event discussion usually disappears once the gathering ends.'),
    solutionTitle: tr('Persistent Opinion Map'),
    detail: tr(
      'Leave with a durable map of consensus, subgroup differences, and unresolved questions that can keep growing between gatherings.',
    ),
  },
  {
    slug: 'digital-groups',
    label: tr('For Groups'),
    icon: faUsers,
    tone: 'gold',
    problemTitle: tr('Platform-Owned Group Data'),
    problem: tr(
      'Online communities rarely own the preference data, membership boundaries, or AI systems built from what they collectively know.',
    ),
    solutionTitle: tr('Representative Models'),
    detail: tr(
      'Codify group preferences over time and keep community data attributable, licensable, and revocable. Training representative AI models from it is planned.',
    ),
  },
];

// The Demo button opens the Reverse Alignment session, a listed one. demo-sh's
// Worker predates voice interviews, group recording and the prompt for a
// person's own AI.
export const ABOUT_DEMO_SESSION_SLUG = 'rxc-ra-2';

export const getAboutDemoSessionPath = (selection = readStoredGlobalSessionSelection()) => {
  const scopeMode = String(selection?.selectedSessionScope || '')
    .trim()
    .toLowerCase();
  if (scopeMode === 'list') {
    const firstScopedSlug = derivePrimarySessionSlugFromList(selection?.selectedSessionSlugs || []);
    if (firstScopedSlug) return `/session/${encodeURIComponent(firstScopedSlug)}`;
  }
  return `/session/${encodeURIComponent(ABOUT_DEMO_SESSION_SLUG)}`;
};

export const getRecognitionSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export const getRecognitionFallback = (name: string) =>
  name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((chunk: string) => chunk[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
