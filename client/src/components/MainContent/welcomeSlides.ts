import modalPicture0 from '../../assets/img/explainer_first.png';
import modalPicture1 from '../../assets/img/welcome_toolkit.png';
import modalPicture2 from '../../assets/img/welcome_goals.png';
import modalPicture3 from '../../assets/img/welcome_built_to_help.png';
import modalPicture4 from '../../assets/img/welcome_because.png';
import modalPicture5 from '../../assets/img/welcome_looking_for.png';
import { tr } from '../../utilities/i18n/translate';

export type WelcomeSlideMediaButtonVariant = 'standard' | 'centered';
export type WelcomeSlideImageVariant = 'intro' | 'toolkit' | 'goals' | 'audience' | 'motivation' | 'collaborators';

export type WelcomeSlide = {
  key: string;
  title: string;
  overlayTitle: string;
  textAlign: 'center' | 'left' | 'right';
  mediaLayout?: 'default' | 'flushBottom' | 'centered';
  mediaButtonVariant: WelcomeSlideMediaButtonVariant;
  imageVariant: WelcomeSlideImageVariant;
  image: string;
  imageAlt: string;
  // One sentence per bullet with its bold part in <b>…</b>, so a translation can move the bold part.
  bulletPoints: string[];
};

// A bullet's text before, inside and after its <b>…</b>. The spaces beside the bold part come apart as gaps, drawn
// between the parts, so English keeps its markup and a language without spaces gets none.
export const splitWelcomeBullet = (bullet: string) => {
  const [, before = bullet, beforeGap = '', bold = '', afterGap = '', after = ''] =
    /^([\s\S]*?)(\s*)<b>([\s\S]*?)<\/b>(\s*)([\s\S]*)$/.exec(bullet) || [];
  return { before, beforeGap, bold, afterGap, after };
};

export const WELCOME_SLIDES: WelcomeSlide[] = [
  {
    key: 'intro',
    title: '',
    // i18n-ignore: the product's name
    overlayTitle: 'Context Engine',
    textAlign: 'center',
    mediaLayout: 'flushBottom',
    mediaButtonVariant: 'standard',
    imageVariant: 'intro',
    image: modalPicture0,
    imageAlt: tr('A person made of dots wondering: What is Context Engine?'),
    bulletPoints: ['', ''],
  },
  {
    key: 'toolkit',
    title: '',
    overlayTitle: tr('What Is Context Engine?'),
    textAlign: 'left',
    mediaLayout: 'centered',
    mediaButtonVariant: 'centered',
    imageVariant: 'toolkit',
    image: modalPicture1,
    imageAlt: tr('Three people made of dots whose thoughts join one shared thought bubble'),
    bulletPoints: [
      tr('<b>A toolkit</b> for large-group discourse and coordination'),
      tr('<b>A place</b> for social voting games and experiments'),
      tr('<b>An interactive database</b> of AI ideas (you can improve)'),
    ],
  },
  {
    key: 'goals',
    title: tr('Goals'),
    overlayTitle: tr('Goals'),
    textAlign: 'right',
    mediaButtonVariant: 'standard',
    imageVariant: 'goals',
    image: modalPicture2,
    imageAlt: tr('A person made of dots placing the last dot on top of a pyramid of dots'),
    bulletPoints: [
      tr('<b>Open-source templates</b> for digital deliberation processes'),
      tr('<b>Finding top 1%</b> of AI policies and predictions'),
      tr('<b>Advancing Public Goods</b> ideation and funding'),
    ],
  },
  {
    key: 'built-to-help',
    title: tr('Built To Help'),
    overlayTitle: tr('Built To Help'),
    textAlign: 'center',
    mediaButtonVariant: 'standard',
    imageVariant: 'audience',
    image: modalPicture3,
    imageAlt: tr('A person made of dots looking closely at a cluster of dots through a magnifying glass'),
    bulletPoints: [
      tr('<b>The Public</b> access and shape AI policy discourse'),
      tr('<b>Researchers</b> navigate and contribute concepts'),
      tr('<b>Digital Groups</b> organize and monetize data'),
    ],
  },
  {
    key: 'because',
    title: tr('Because'),
    overlayTitle: tr('Because'),
    textAlign: 'left',
    mediaButtonVariant: 'centered',
    imageVariant: 'motivation',
    image: modalPicture4,
    imageAlt: tr('A person made of dots under a storm of thought bubbles'),
    bulletPoints: [
      tr('<b>Info Overwhelm</b> multiplies other shared risks'),
      tr('<b>Preference Data</b> is valuable and can influence AI outcomes'),
      tr('<b>Everyone</b> will be affected by AI decisions'),
    ],
  },
  {
    key: 'looking-for',
    title: tr('Looking For'),
    overlayTitle: tr('Looking For'),
    textAlign: 'left',
    mediaButtonVariant: 'standard',
    imageVariant: 'collaborators',
    image: modalPicture5,
    imageAlt: tr('A person made of dots planting a tree whose leaves are dots'),
    bulletPoints: [
      tr('<b>Ideas</b> for further tools'),
      tr('<b>Cryptography Experts</b> for (ZK, FHE, TEE, AI, ...) features'),
      tr('<b>Collaborators</b> for demos and trials'),
    ],
  },
];

export const getWelcomeSlide = (index = 0): WelcomeSlide | null => {
  if (WELCOME_SLIDES.length === 0) return null;
  if (Number.isFinite(index) && index >= 0 && index < WELCOME_SLIDES.length) {
    return WELCOME_SLIDES[index];
  }
  return WELCOME_SLIDES[0];
};
