import type { PlaylistCoverClimb } from '@boardsesh/graphql/operations/playlists';

/**
 * Real Kilter Homewall climbs (layout 8) at 40°, the cover climbs of the Discover
 * library stories, keyed by the story playlist they lead. The Boardsesh mixes'
 * climbs are their real first climbs by position; every other list takes a
 * well-repeated climb in its grade band. Copied from the dev database for the
 * round-3 cover mocks: names and frames only, no climber data beyond the name.
 */
export const DISCOVER_STORY_COVER_CLIMBS: Readonly<Record<string, readonly PlaylistCoverClimb[]>> = {
  // Even Keel (V5), super sweet (V5), TRS (V7)
  'crowd-favorites-40': [
    {
      uuid: '9E74A82E3E894F5EB38E12918A710048',
      frames: 'p4131r44p4180r45p4186r43p4246r43p4298r43p4301r43p4352r42p4361r43p4378r45p4382r42p4408r45p4413r43',
      layoutId: 8,
      compatibleSizeIds: null,
    },
    {
      uuid: '64D0AE7BB1DA4F4E846B68F4C339B846',
      frames: 'p4146r45p4150r45p4207r42p4208r42p4213r43p4241r43p4295r45p4334r44p4360r43p4411r45',
      layoutId: 8,
      compatibleSizeIds: null,
    },
    {
      uuid: 'a5c526e6-3c45-41dc-97e7-025a13c9ce86',
      frames: 'p4150r12p4300r13p4301r13p4389r13p4276r14p4117r15p4321r15p4411r15p4154r13p4240r13',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Sloppy Bird (V6)
  g1: [
    {
      uuid: 'bc4143e7-add1-4ffb-9e09-bea615a618c9',
      frames:
        'p4361r13p4397r13p4381r15p4301r13p4152r15p4219r13p4153r15p4125r15p4295r12p4372r12p4205r15p4409r15p4298r13p4290r15p4189r14p4131r14',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // High Load (Kids) (?)
  g2: [
    {
      uuid: 'f55aeccfaba0454590c6f115b4d61237',
      frames: 'p4176r45p4210r42p4235r45p4238r42p4241r44p4264r45p4269r43',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Moon Landing (V3)
  q1: [
    {
      uuid: '2657B92D24E541098E27963FFE5B5B0C',
      frames:
        'p4125r42p4146r45p4149r45p4180r45p4212r43p4214r43p4235r45p4238r42p4268r45p4272r43p4274r43p4334r44p4363r44',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Heat Wave (V6)
  q2: [
    {
      uuid: '765B981977014517A10E5E3D0828696D',
      frames: 'p4180r42p4209r42p4211r43p4262r45p4270r43p4301r43p4330r43p4362r43p4363r44p4414r45',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Guessing Games (V4)
  q3: [
    {
      uuid: 'FC08DF05598B46BFB404BEDCA07685A2',
      frames: 'p4123r42p4176r45p4238r42p4241r43p4264r45p4276r44p4301r43p4330r43p4354r45p4362r43',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Young and Beautiful (V1)
  q5: [
    {
      uuid: '8ECD9738FC0A4F549DCDFE288B12522A',
      frames: 'p4122r45p4125r42p4147r45p4158r43p4182r42p4185r43p4189r44p4215r43p4218r44p4265r45p4269r45',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Half Mast (V3)
  q6: [
    {
      uuid: 'EBF35B35CF384C53840F4B39EC6D3FBE',
      frames:
        'p4205r45p4241r43p4262r45p4265r45p4296r43p4326r43p4328r43p4331r43p4334r44p4352r42p4363r44p4378r45p4412r42p4418r43',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Angel Eyes (V5)
  p1: [
    {
      uuid: '9CD48F5E74D04A22AFF6371135790345',
      frames: 'p4180r45p4189r44p4241r43p4262r45p4274r43p4299r43p4354r42p4408r45p4415r42',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Gone sledding (V1)
  p2: [
    {
      uuid: 'F9F0E243AC2940DE8100C095D40F1110',
      frames: 'p4205r45p4208r42p4240r45p4241r43p4266r45p4269r42p4272r43p4321r45p4331r43p4334r44p4363r44',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Lightest Pair of Shorts (V4)
  p3: [
    {
      uuid: 'A6E04278AE294E03AD9DD2A8E0CDE31F',
      frames:
        'p4131r44p4156r43p4158r43p4189r44p4201r45p4214r43p4225r45p4272r43p4292r45p4296r43p4328r43p4352r42p4408r45p4412r42',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // daisy (V5)
  p5: [
    {
      uuid: '2D27AA7DFAD847F2A2825047B2D37FDB',
      frames:
        'p4117r45p4150r42p4233r45p4238r43p4269r43p4301r43p4327r43p4330r43p4350r45p4391r44p4410r45p4411r45p4419r44',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // whampoa market (V2)
  n1: [
    {
      uuid: 'B640A6174BD640B6B14C81CAB43AE236',
      frames:
        'p4129r43p4148r45p4149r45p4189r44p4210r45p4214r43p4215r43p4218r44p4241r43p4262r45p4269r43p4296r42p4354r42p4378r45',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Hot Beers (V5)
  n2: [
    {
      uuid: 'A6A23D3978004096A03605041CF561C2',
      frames: 'p4131r44p4151r45p4159r43p4186r43p4266r45p4273r43p4299r43p4302r43p4326r42p4357r42',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // ginko (V10)
  n3: [
    {
      uuid: '4F6E629338FE4EA381B7DAA86F73F294',
      frames: 'p4182r45p4211r45p4275r44p4277r44p4281r43p4347r45p4353r42p4379r45p4395r43p4397r43p4413r42',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // Small Scene (V6)
  n4: [
    {
      uuid: 'e8aaa33ba6984bffab4b3598e2b8fabd',
      frames: 'p4218r44p4278r43p4299r43p4307r43p4347r45p4354r42p4360r43p4368r43p4407r45p4410r45',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
  // The Nickelbacker (V4)
  n5: [
    {
      uuid: '00F488CF21134F65982D8D99B73B649F',
      frames:
        'p4122r42p4125r43p4143r45p4146r45p4149r42p4170r45p4182r43p4235r45p4242r43p4255r45p4272r43p4274r43p4334r44p4363r44',
      layoutId: 8,
      compatibleSizeIds: null,
    },
  ],
};
