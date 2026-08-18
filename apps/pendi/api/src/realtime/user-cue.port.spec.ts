import { pickUserCueSink, type UserCueSink } from './user-cue.port';

/**
 * Which sink a per-user cue goes into.
 *
 * The stakes are asymmetric, which is why this is tested at all. Picking the
 * local hub when a broker exists does not fail loudly — SSE still works, the
 * web app still updates, and the only casualty is a chat adapter in another
 * container whose live card silently stops following the timer. Nothing in a
 * running deployment reports that; a test has to.
 */

const sink = (name: string): UserCueSink & { name: string } => ({
  name,
  emitToUser: () => undefined,
});

describe('pickUserCueSink', () => {
  const bus = sink('bus');
  const local = sink('local');

  it('publishes onto the bus when a broker is configured', () => {
    expect(pickUserCueSink('amqp://pendi:pw@rabbitmq:5672', bus, local)).toBe(
      bus,
    );
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    // Compose interpolates an unset variable to the empty string, so this is
    // what "no broker" actually looks like in a real deployment — not absence.
    ['empty', ''],
    ['whitespace', '   '],
  ])('stays local when the url is %s', (_label, url) => {
    expect(pickUserCueSink(url, bus, local)).toBe(local);
  });
});
