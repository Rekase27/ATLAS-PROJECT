import { describe, expect, it } from 'vitest';
import { NoteIndex } from '../../src/notes/noteIndex';
import { matchesFilters, parseQuery } from '../../src/search/query';

describe('parseQuery', () => {
  it('splits words, phrases, tags, paths and left-out words', () => {
    expect(parseQuery('river tag:Travel #food/asia path:"Trips 2026" "night market" -rain path:notes')).toEqual({
      words: 'river',
      phrases: ['night market'],
      tags: ['travel', 'food/asia'],
      paths: ['trips 2026', 'notes'],
      exclude: ['rain'],
    });
  });
  it('a bare operator or lone dash is just a word', () => {
    expect(parseQuery('tag: - #')).toMatchObject({ words: 'tag: - #', tags: [], exclude: [] });
  });
  it('an unclosed quote runs to the end', () => {
    expect(parseQuery('"half open').phrases).toEqual(['half open']);
  });
});

describe('matchesFilters', () => {
  const n = { path: 'Trips/Tokyo.md', tags: ['travel', 'food/asia'], text: 'Ramen at the night   market, no rain.' };
  it('tags match exactly or as a parent of nested tags', () => {
    expect(matchesFilters(parseQuery('tag:food'), n)).toBe(true);
    expect(matchesFilters(parseQuery('tag:foo'), n)).toBe(false);
  });
  it('paths, phrases (spacing ignored) and left-out words', () => {
    expect(matchesFilters(parseQuery('path:trips "night market"'), n)).toBe(true);
    expect(matchesFilters(parseQuery('"market night"'), n)).toBe(false);
    expect(matchesFilters(parseQuery('-rain'), n)).toBe(false);
    expect(matchesFilters(parseQuery('path:work'), n)).toBe(false);
  });
});

describe('NoteIndex.query with operators', () => {
  const index = new NoteIndex();
  index.update('Trips/Tokyo.md', '# Tokyo\n\nRamen at the night market. #travel #food/asia\n');
  index.update('Trips/Paris.md', '# Paris\n\nA market at night, then rain. #travel\n');
  index.update('Work/Market plan.md', '# Market plan\n\nThe market for notes. #work\n');
  const paths = (q: string) => index.query(q).map((h) => h.path).sort();

  it('words narrowed by a tag or a folder', () => {
    expect(paths('market')).toEqual(['Trips/Paris.md', 'Trips/Tokyo.md', 'Work/Market plan.md']);
    expect(paths('market tag:travel')).toEqual(['Trips/Paris.md', 'Trips/Tokyo.md']);
    expect(paths('market path:work')).toEqual(['Work/Market plan.md']);
  });
  it('exact phrases and left-out words', () => {
    expect(paths('"night market"')).toEqual(['Trips/Tokyo.md']);
    expect(paths('market -rain')).toEqual(['Trips/Tokyo.md', 'Work/Market plan.md']);
  });
  it('filters alone list every matching note', () => {
    expect(paths('tag:travel')).toEqual(['Trips/Paris.md', 'Trips/Tokyo.md']);
    expect(paths('#food')).toEqual(['Trips/Tokyo.md']);
    expect(paths('path:trips -ramen')).toEqual(['Trips/Paris.md']);
  });
  it('snippets highlight the phrase', () => {
    expect(index.query('"night market"')[0]!.snippet?.match.toLowerCase()).toBe('night market');
  });
});
