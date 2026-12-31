import { describe, expect, it } from 'vite-plus/test';
import { hasLink, NoticeBodySchema } from '../graphql/resolvers/social/gym-notices/text';
import { NEW_SET } from './helpers/gym-notice-world';

describe('what counts as a link', () => {
  it.each([
    'https://example.com',
    'See www.gym',
    'mail gym@example.com',
    'Mail us: info@gym.space',
    'INFO@GYM.IO',
    'EXAMPLE.COM',
    'our-gym.co.uk',
    'gym.shop',
    'bit.ly/abc',
    't.me/ourgym',
    'gym\u200B.com',
    'gym．com',
    'höhle.de',
    'gym.at',
    'our-gym.live now',
    'Book on gym.it',
    'gym.it, or at the desk',
    'gym.it\nSee you',
    'gym\u034F.com',
  ])('%s', (body) => {
    expect(hasLink(body)).toBe(true);
  });

  it.each([
    NEW_SET,
    'Closed Mon.Fri/Sat open',
    'Ends Friday.Shop is open.',
    'Open 9.30-22.00, 7.30/8.30 on weekends',
    'From 9 a.m./10 a.m. on',
    'New holds... V2/V3 on the left',
    'Set by Sam & Jo. Come and try!',
    'New set.\nCome by',
    'New set.it is hard',
    'Closed today.At 9 we open',
    'Follow @ourgym',
    'Kilter @ 40. Come by',
    'V4@40.5',
    // These get through on purpose (docs/product/gym-notices.md).
    'gym dot com',
    'Call 020 7946 0018',
    'gym.it today',
  ])('not in %s', (body) => {
    expect(hasLink(body)).toBe(false);
  });
});

describe('what a notice keeps of its text', () => {
  it.each([
    ['One\n\n\n\nTwo', 'One\n\nTwo'],
    ['One\r\n \r\n\t\r\nTwo', 'One\n\nTwo'],
    ['One\u2028\u2028\u2028Two', 'One\n\nTwo'],
    ['One\n\nTwo\nThree', 'One\n\nTwo\nThree'],
    ['  One  ', 'One'],
  ])('%j', (typed, kept) => {
    expect(NoticeBodySchema.parse(typed)).toBe(kept);
  });

  it.each(['\u3164', '\u2800 \u2800', '\u115F', '\u034F', '\u200B'])('refuses %j, which draws nothing', (typed) => {
    expect(NoticeBodySchema.safeParse(typed).success).toBe(false);
  });

  it('counts 280 the way JavaScript does, so most emoji are two', () => {
    expect(NoticeBodySchema.safeParse('🧗'.repeat(140)).success).toBe(true);
    expect(NoticeBodySchema.safeParse('🧗'.repeat(141)).success).toBe(false);
  });
});
