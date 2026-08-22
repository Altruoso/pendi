import { pickUserCueSink, type UserCueSink } from './user-cue.port';

/**
 * The stakes are asymmetric, which is why this is tested at all: picking the
 * local hub when a broker exists fails SILENTLY. SSE still works and the web app
 * still updates; the only casualty is another container's live card, which
 * nothing in a running deployment reports.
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
    // Compose interpolates an unset variable to the empty string, so this — not
    // absence — is what "no broker" looks like in a real deployment.
    ['empty', ''],
    ['whitespace', '   '],
  ])('stays local when the url is %s', (_label, url) => {
    expect(pickUserCueSink(url, bus, local)).toBe(local);
  });
});
