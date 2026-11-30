import fs from 'fs';
import path from 'path';
import { WELCOME_SLIDES, splitWelcomeBullet } from './welcomeSlides.js';

describe('welcome slide assets', () => {
  it('uses one light, transparent dot picture per slide', () => {
    const source = fs.readFileSync(path.join(__dirname, 'welcomeSlides.ts'), 'utf8');
    const files = [...source.matchAll(/from '\.\.\/\.\.\/assets\/img\/([^']+)'/g)].map((match) => match[1]);

    expect(files).toEqual([
      'explainer_first.png',
      'welcome_toolkit.png',
      'welcome_goals.png',
      'welcome_built_to_help.png',
      'welcome_because.png',
      'welcome_looking_for.png',
    ]);
    files.slice(1).forEach((file) => {
      const png = fs.readFileSync(path.join(__dirname, '../../assets/img', file));
      // Trimmed to the drawing so it fills its slot; never larger than the 1024 px source.
      expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(600);
      expect(png.readUInt32BE(16)).toBeLessThanOrEqual(1024);
      expect(png.readUInt32BE(20)).toBeGreaterThanOrEqual(600);
      expect(png.readUInt32BE(20)).toBeLessThanOrEqual(1024);
      // Colour type 3 is a palette; its tRNS chunk carries the transparency every theme relies on.
      expect(png[25]).toBe(3);
      expect(png.includes(Buffer.from('tRNS'))).toBe(true);
      expect(png.length).toBeLessThan(80 * 1024);
    });
    WELCOME_SLIDES.forEach((slide) => expect(slide.imageAlt).toMatch(/^(A person|Three people) made of dots /));
  });
});

describe('welcome slide bullets', () => {
  it('writes each bullet as one sentence with one bold part', () => {
    WELCOME_SLIDES.flatMap((slide) => slide.bulletPoints)
      .filter(Boolean)
      .forEach((bullet) => expect(bullet).toMatch(/^[^<]*<b>[^<]+<\/b>[^<]*$/));
  });

  it('splits at the bold part wherever a translation puts it', () => {
    expect(splitWelcomeBullet('<b>A toolkit</b> for large-group discourse')).toEqual({
      before: '',
      beforeGap: '',
      bold: 'A toolkit',
      afterGap: ' ',
      after: 'for large-group discourse',
    });
    expect(splitWelcomeBullet('大規模な議論のための<b>ツールキット</b>')).toEqual({
      before: '大規模な議論のための',
      beforeGap: '',
      bold: 'ツールキット',
      afterGap: '',
      after: '',
    });
    expect(splitWelcomeBullet('No bold part')).toMatchObject({ before: 'No bold part', bold: '', after: '' });
  });
});
