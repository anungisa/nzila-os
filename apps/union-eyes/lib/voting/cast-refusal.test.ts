import { describe, expect, it } from 'vitest';
import { castRefusal } from './cast-refusal';

describe('what a voter is told when a ballot is refused', () => {
  it('answers each known refusal with its own status', () => {
    expect(castRefusal(new Error('Vote already cast'))).toMatchObject({ code: 'CONFLICT' });
    expect(castRefusal(new Error('Voter is not eligible'))).toMatchObject({ code: 'FORBIDDEN' });
    expect(castRefusal(new Error('Option does not belong to this voting session'))).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(castRefusal(new Error('Ballot is outside the voting window'))).toMatchObject({ code: 'CONFLICT' });
  });

  it('never turns an internal failure into a sentence for the voter', () => {
    expect(castRefusal(new Error('insert into "votes" violates row-level security'))).toBeNull();
    expect(castRefusal('Vote already cast')).toBeNull();
  });
});
