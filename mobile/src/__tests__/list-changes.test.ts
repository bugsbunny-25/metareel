import { type ListRules, listStep, stillList } from '@/lib/list-changes';

type Row = { id: string; text?: string };
const rules: ListRules<Row> = { key: (r) => r.id };
const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id }));
const start = stillList(rows('a', 'b', 'c'));

describe('listStep', () => {
  it('keeps a deleted row until its cell knows it is leaving', () => {
    const s = listStep(start, rules, rows('a', 'c'));
    expect(s.phase).toBe('ready');
    expect([...s.leaving]).toEqual(['b']);
    expect(s.shown.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('marks a new row between the others as arriving', () => {
    const s = listStep(start, rules, rows('n', 'a', 'b', 'c'));
    expect(s.phase).toBe('ready');
    expect([...s.arrived]).toEqual(['n']);
  });

  it('just shows another page, unless rows are added at the end', () => {
    const more = rows('a', 'b', 'c', 'd', 'e');
    expect(listStep(start, rules, more)).toMatchObject({ phase: 'still', shown: more });
    expect([...listStep(start, { ...rules, tail: true }, more).arrived]).toEqual(['d', 'e']);
  });

  it('just shows the first load and a list that changed a lot', () => {
    expect(listStep(stillList<Row>([]), { ...rules, tail: true }, rows('a')).phase).toBe('still');
    expect(listStep(start, rules, rows('1', '2', '3', 'a')).phase).toBe('still');
  });

  it('shows changed text without moving, also while something moves', () => {
    const text = [{ id: 'a', text: 'x' }, ...rows('b', 'c')];
    expect(listStep(start, rules, text)).toMatchObject({ phase: 'still', shown: text });
    const playing = { ...start, phase: 'play' as const, arrived: new Set(['a']) };
    expect(listStep(playing, rules, text)).toMatchObject({ phase: 'play', shown: text });
  });

  it('is the same state for rows made anew that say the same', () => {
    const same = (a: Row, b: Row) => a.text === b.text;
    expect(listStep(start, { ...rules, same }, rows('a', 'b', 'c'))).toBe(start);
  });
});
