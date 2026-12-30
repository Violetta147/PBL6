const letters: Record<string, string> = {
  a: 'a', ă: 'aw', â: 'aa', b: 'b', c: 'c', d: 'd', đ: 'dd', e: 'e', ê: 'ee',
  g: 'g', h: 'h', i: 'i', k: 'k', l: 'l', m: 'm', n: 'n', o: 'o', ô: 'oo',
  ơ: 'ow', p: 'p', q: 'q', r: 'r', s: 's', t: 't', u: 'u', ư: 'uw',
  v: 'v', x: 'x', y: 'y',
};
const tones: Record<string, string> = {
  '\u0300': 'huyen', '\u0301': 'sac', '\u0309': 'hoi', '\u0303': 'nga', '\u0323': 'nang',
};

export const alphabetKeys = new Set([
  ...Object.values(letters).map(letter => 'abc:' + letter),
  ...Object.values(tones).map(tone => 'tone:' + tone),
]);

export function spellWord(word: string): string[] | null {
  const decomposed = word.toLocaleLowerCase('vi-VN').normalize('NFD');
  const marks = [...decomposed].filter(char => tones[char]);
  const base = [...[...decomposed].filter(char => !tones[char]).join('').normalize('NFC')];
  if (!base.length || base.some(char => !letters[char]) || marks.length > 1) return null;
  return [
    ...base.map(char => 'abc:' + letters[char]),
    ...marks.map(mark => 'tone:' + tones[mark]),
  ];
}
