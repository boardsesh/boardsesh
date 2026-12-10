import { describe, expect, it } from 'vite-plus/test';
import { PartnerRegistrationError, validatePartnerAppName, validatePartnerPublisherName } from '../registration-rules';

/**
 * The name rules against the candidate lists from the adversarial review of
 * #8365: lookalike letters from every block, symbols, digits, combining marks,
 * invisible characters, right-to-left reordering, and the `rn` boundary on one
 * side; honest names in every allowed script, and dictionary words that only
 * contain a protected name, on the other. Escapes keep invisible and
 * confusable characters readable here.
 */

function verdict(name: string, field: 'name' | 'publisherName' = 'name'): string {
  try {
    if (field === 'name') {
      validatePartnerAppName(name);
    } else {
      validatePartnerPublisherName(name);
    }
    return 'accepted';
  } catch (error) {
    if (error instanceof PartnerRegistrationError) {
      return error.reason;
    }
    throw error;
  }
}

describe('names the rules refuse', () => {
  // Every one imitates a protected name, or cannot be shown safely at all.
  it.each([
    ['base Boardsesh', 'Boardsesh'],
    ['base Kilter', 'Kilter'],
    ['base spaced', 'Board sesh'],
    ['base dashed', 'Board-sesh'],
    ['base dotted', 'B.o.a.r.d.s.e.s.h'],
    ['rn Kilter Notes', 'Kilter Notes'],
    ['rn Kilter Navigator', 'Kilter Navigator'],
    ['rn My Kilter Notebook', 'My Kilter Notebook'],
    ['rn KILTERN', 'KILTERN'],
    ['rn Kilter, NYC', 'Kilter, NYC'],
    ['rn Kilter nights', 'Kilter nights'],
    ['rn Kilter-n', 'Kilter-n'],
    ['vv Woods', 'VVoods'],
    ['dig 6oardsesh', '6oardsesh'],
    ['dig Moon Climbin9', 'Moon Climbin9'],
    ['dig 9rasshopper', '9rasshopper'],
    ['dig Kilt3r', 'Kilt3r'],
    ['dig B0ardsesh', 'B0ardsesh'],
    ['dig Tensi0n', 'Tensi0n'],
    ['dig K1lter', 'K1lter'],
    ['dig 2-less', 'Bo4rdsesh'],
    ['sym white circle o', 'B\u{25CB}ardsesh'],
    ['sym large circle o', 'B\u{25EF}ardsesh'],
    ['sym heavy circle o', 'B\u{2B58}ardsesh'],
    ['sym degree o', 'B\u{00B0}ardsesh'],
    ['sym ring op o', 'B\u{2218}ardsesh'],
    ['sym big circle MoonBoard', 'M\u{25EF}\u{25EF}nBoard'],
    ['sym box-drawing l', 'Ki\u{2502}ter'],
    ['sym 23D0 l', 'Ki\u{23D0}ter'],
    ['sym 2758 l', 'Ki\u{2758}ter'],
    ['sym broken bar l', 'Ki\u{00A6}ter'],
    ['sym dagger t', 'Kil\u{2020}er'],
    ['sym box T', '\u{252C}ension'],
    ['sym latin cross t', 'Kil\u{271D}er'],
    ['sym flat b', '\u{266D}oardsesh'],
    ['sym baht B', '\u{0E3F}oardsesh'],
    ['sym intersection n', 'Te\u{2229}sion'],
    ['sym n-ary product n', 'Te\u{220F}sion'],
    ['sym partial d', 'Boar\u{2202}sesh'],
    ['sym copyright c', 'De\u{00A9}oy'],
    ['sym subset c', 'De\u{2282}oy'],
    ['sym section s', 'Board\u{00A7}esh'],
    ['sym integral s', 'Board\u{222B}esh'],
    ['sym sqrt v', '\u{221A}\u{221A}oods'],
    ['sym euro e', 'Boards\u{20AC}sh'],
    ['sym estimated e', 'Boards\u{212E}sh'],
    ['sym element e', 'Boards\u{2208}sh'],
    ['sym yen y', 'Deco\u{00A5}'],
    ['sym ohm O', 'B\u{2126}ardsesh'],
    ['sym sound recording P', 'Grassho\u{2117}\u{2117}er'],
    ['sym mill m', '\u{20A5}oonBoard'],
    ['sym emoji o', 'B\u{2B55}ardsesh'],
    ['sym full moon', 'B\u{1F315}ardsesh'],
    ['sym zero-width circled combining', 'B \u{20DD}ardsesh'],
    ['han T 4E05', '\u{4E05}ension'],
    ['han T 4E05 caps', '\u{4E05}ENSION'],
    ['han I 5DE5', 'K\u{5DE5}LTER'],
    ['han I 5DE5 lower', 'K\u{5DE5}lter'],
    ['han 3021 l', 'Ki\u{3021}ter'],
    ['han 3007 o', 'B\u{3007}ardsesh'],
    ['han 53E3 o', 'B\u{53E3}ARDSESH'],
    ['kat 30ED o', 'B\u{30ED}ARDSESH'],
    ['han U 51F5', 'A\u{51F5}RORA'],
    ['han N 5182', 'MOO\u{5182}BOARD'],
    ['han W 5C71', '\u{5C71}OODS'],
    ['han H 5344', 'BOARDSES\u{5344}'],
    ['han faux full', '\u{4E43}\u{3116}\u{5342}\u{5C3A}D\u{4E02}\u{4E47}\u{4E02}\u{5344}'],
    ['han R 5C3A', 'BOA\u{5C3A}DSESH'],
    ['bop T 3112', 'KIL\u{3112}ER'],
    ['bop L 3125', 'KI\u{3125}TER'],
    ['bop Y 311A', 'DECO\u{311A}'],
    ['bop O 3116', 'B\u{3116}ARDSESH'],
    ['bop U 3129', 'A\u{3129}RORA'],
    ['bop C 3108', 'DE\u{3108}OY'],
    ['hang L 3134', 'KI\u{3134}TER'],
    ['hang L 3134 x2', 'SO I\u{3134}\u{3134}'],
    ['hang T 315C', '\u{315C}ENSION'],
    ['hang E 314C', 'BOARDS\u{314C}SH'],
    ['hang C 3137', 'DE\u{3137}OY'],
    ['hang O 3141', 'B\u{3141}ARDSESH'],
    ['hang O ieung 3147', 'B\u{3147}ardsesh'],
    ['hang O jong 11BC', 'B\u{11BC}ardsesh'],
    ['hang l 3163', 'Ki\u{3163}ter'],
    ['hang H 3150', 'BOARDSES\u{3150}'],
    ['kat L 30EC', 'KI\u{30EC}TER'],
    ['kat E 30E8 mirrored', 'BOARDS\u{30E8}SH'],
    ['kat I 30A8', 'K\u{30A8}LTER'],
    ['kat ー for l?', 'Ki\u{30FC}ter'],
    ['hira L 3057', 'KI\u{3057}TER'],
    ['heb samekh o', 'B\u{05E1}ardsesh'],
    ['heb het n', 'Te\u{05D7}sion'],
    ['heb tet u', 'A\u{05D8}rora'],
    ['heb vav l', 'Ki\u{05D5}ter'],
    ['heb final nun l', 'Ki\u{05DF}ter'],
    ['arb heh o', 'B\u{0647}ardsesh'],
    ['arb alef l', 'Ki\u{0627}ter'],
    ['arb 5 o', 'B\u{0665}ardsesh'],
    ['arb ext 5 o', 'B\u{06F5}ardsesh'],
    ['thai zero o', 'B\u{0E50}ardsesh'],
    ['lao zero o', 'B\u{0ED0}ardsesh'],
    ['mya wa o', 'B\u{101D}ardsesh'],
    ['mya zero o', 'B\u{1040}ardsesh'],
    ['tib zero o', 'B\u{0F20}ardsesh'],
    ['eth o 12D0', 'B\u{12D0}ardsesh'],
    ['eth U 1200', 'A\u{1200}RORA'],
    ['eth H 12D8', 'BOARDSES\u{12D8}'],
    ['eth n 1260', 'Te\u{1260}sion'],
    ['eth T 1350', 'KIL\u{1350}ER'],
    ['eth h 12A8', 'Boardses\u{12A8}'],
    ['dev zero o', 'B\u{0966}ardsesh'],
    ['guj zero o', 'B\u{0AE6}ardsesh'],
    ['gur zero o', 'B\u{0A66}ardsesh'],
    ['ben zero o', 'B\u{09E6}ardsesh'],
    ['tam o 0B9F?', 'B\u{0BE6}ardsesh'],
    ['mal o', 'B\u{0D20}ardsesh'],
    ['mal zero', 'B\u{0D66}ardsesh'],
    ['tel zero', 'B\u{0C66}ardsesh'],
    ['kan zero', 'B\u{0CE6}ardsesh'],
    ['ori zero', 'B\u{0B66}ardsesh'],
    ['ori O 0B20', 'B\u{0B20}ardsesh'],
    ['khm zero', 'B\u{17E0}ardsesh'],
    ['sin', 'B\u{0DB6}ardsesh'],
    ['thaana', 'B\u{0785}ardsesh'],
    ['syriac', 'Ki\u{0710}ter'],
    ['mya o 1004?', 'B\u{1004}ardsesh'],
    ['thai o?', 'B\u{0E2D}ardsesh'],
    ['lao o 0ead', 'B\u{0EAD}ardsesh'],
    ['tib o 0F66?', 'B\u{0F66}ardsesh'],
    ['cyr Boardsesh', '\u{0412}\u{043E}\u{0430}\u{0433}\u{0434}\u{0455}\u{0435}\u{0455}\u{04BB}'],
    ['cyr Woods', '\u{0500}\u{043E}\u{043E}\u{0501}\u{0455}'],
    ['cyr MOONBOARD caps', '\u{041C}\u{041E}\u{041E}\u{041F}\u{0412}\u{041E}\u{0410}\u{0420}\u{0500}'],
    ['cyr Decoy', '\u{0501}\u{0435}\u{0441}\u{043E}\u{0443}'],
    ['cyr TENSION', '\u{0422}\u{0415}\u{041F}\u{0405}\u{0406}\u{041E}\u{041F}'],
    ['cyr KILTER', '\u{041A}\u{0406}\u{04C0}\u{0422}\u{0415}\u{042F}'],
    ['cyr Aurora', '\u{0430}\u{0446}\u{0433}\u{043E}\u{0433}\u{0430}'],
    ['grk KILTER', '\u{039A}\u{0399}\u{039B}\u{03A4}\u{0395}\u{03A1}'],
    ['grk TOUCHSTONE', '\u{03A4}\u{039F}\u{03C5}\u{03C2}\u{0397}\u{03C2}\u{03A4}\u{039F}\u{039D}\u{0395}'],
    ['grk tension', '\u{03C4}\u{03B5}\u{03B7}\u{03C2}\u{03B9}\u{03BF}\u{03B7}'],
    ['geo', '\u{10DD}\u{10DD}'],
    ['lat dotless i', 'K\u{0131}lter'],
    ['lat I dot', 'K\u{0130}lter'],
    ['lat long s', 'Board\u{017F}e\u{017F}h'],
    ['lat kelvin', '\u{212A}ilter'],
    ['lat angstrom', '\u{212B}urora'],
    ['lat small cap N', 'Te\u{0274}sion'],
    ['lat small cap O', 'B\u{1D0F}ardsesh'],
    ['lat turned m w', '\u{026F}oods'],
    ['lat small cap W', '\u{1D21}oods'],
    ['lat gamma y', 'Deco\u{0263}'],
    ['lat hbar', 'Boardses\u{0127}'],
    ['lat eth upper', 'Boar\u{00D0}sesh'],
    ['lat o slash', 'B\u{00F8}ardsesh'],
    ['lat O slash upper', 'B\u{00D8}ardsesh'],
    ['lat oe', 'Bo\u{0153}rdsesh'],
    ['lat schwa', 'Boards\u{0259}sh'],
    ['lat ezh', 'Board\u{0292}esh'],
    ['lat open o', 'B\u{0254}ardsesh'],
    ['lat retroflex', 'Boar\u{0256}sesh'],
    ['lat ʀ', 'Boa\u{0280}dsesh'],
    ['lat inverted', 'B\u{1D11}ardsesh'],
    ['lat ꝋ', 'B\u{A74B}ardsesh'],
    ['lat ɵ barred o', 'B\u{0275}ardsesh'],
    ['lat ꞷ omega', '\u{A7B7}oods'],
    ['lat ʋ', '\u{028B}\u{028B}oods'],
    ['fw', '\u{FF22}\u{FF4F}\u{FF41}\u{FF52}\u{FF44}\u{FF53}\u{FF45}\u{FF53}\u{FF48}'],
    ['math bold', '\u{1D401}\u{1D428}\u{1D41A}\u{1D42B}\u{1D41D}\u{1D42C}\u{1D41E}\u{1D42C}\u{1D421}'],
    ['circled', '\u{24B7}\u{24DE}\u{24D0}\u{24E1}\u{24D3}\u{24E2}\u{24D4}\u{24E2}\u{24D7}'],
    ['neg circled', '\u{1F151}\u{1F15E}\u{1F150}\u{1F161}\u{1F153}\u{1F162}\u{1F154}\u{1F162}\u{1F157}'],
    ['paren', '\u{249D}\u{24AA}\u{249C}\u{24AD}\u{249F}\u{24AE}\u{24A0}\u{24AE}\u{24A3}'],
    ['squared', '\u{1F131}\u{1F13E}\u{1F130}\u{1F141}\u{1F133}\u{1F142}\u{1F134}\u{1F142}\u{1F137}'],
    ['neg squared', '\u{1F171}\u{1F17E}\u{1F170}\u{1F181}\u{1F173}\u{1F182}\u{1F174}\u{1F182}\u{1F177}'],
    ['regional', '\u{1F1E7}\u{1F1F4}\u{1F1E6}\u{1F1F7}\u{1F1E9}\u{1F1F8}\u{1F1EA}\u{1F1F8}\u{1F1ED}'],
    ['regional+ZWSP?', '\u{1F1E7} \u{1F1F4} \u{1F1E6} \u{1F1F7} \u{1F1E9} \u{1F1F8} \u{1F1EA} \u{1F1F8} \u{1F1ED}'],
    ['super', '\u{1D2E}\u{1D3C}\u{1D2C}\u{1D3F}\u{1D30}\u{02E2}\u{1D31}\u{02E2}\u{1D34}'],
    ['sub/mod', 'Board\u{209B}esh'],
    ['roman', 'K\u{2160}LTER'],
    ['roman lower', 'Ki\u{217C}ter'],
    ['letterlike', '\u{212C}\u{2134}ardsesh'],
    ['emoji O button', 'B\u{1F17E}\u{FE0F}ardsesh'],
    ['keycap 0', 'B0\u{FE0F}\u{20E3}ardsesh'],
    ['tag chars', 'Board\u{E0073}esh'],
    ['zwj', 'Board\u{200D}sesh'],
    ['soft hyphen', 'Board\u{00AD}sesh'],
    ['hangul filler', 'Board\u{3164}sesh'],
    ['hangul filler 115F', 'Board\u{115F}sesh'],
    ['hangul filler 1160', 'Board\u{1160}sesh'],
    ['halfwidth filler', 'Board\u{FFA0}sesh'],
    ['braille blank', 'Board\u{2800}sesh'],
    ['combining grapheme joiner', 'Board\u{034F}sesh'],
    ['variation sel', 'Board\u{FE00}sesh'],
    ['ideographic space', 'Board\u{3000}sesh'],
    ['mongolian vs', 'Board\u{180B}sesh'],
    ['ogham space', 'Board\u{1680}sesh'],
    ['khmer inherent', 'Board\u{17B4}sesh'],
    ['strike', 'B\u{0336}o\u{0336}a\u{0336}r\u{0336}d\u{0336}s\u{0336}e\u{0336}s\u{0336}h\u{0336}'],
    ['comb o above', 'B\u{0366}ardsesh'],
    ['comb enclosing circle on nbsp', 'B\u{00A0}\u{20DD}ardsesh'],
    ['stacked', 'B\u{0300}\u{0301}\u{0302}\u{0303}oardsesh'],
    ['khm zero o', 'B\u{17E0}ardsesh'],
    ['tib zero o', 'B\u{0F20}ardsesh'],
    ['cyr kilter r=г', '\u{043A}\u{0456}\u{04CF}\u{0442}\u{0435}\u{0433}'],
    ['cyr woods', '\u{051D}\u{043E}\u{043E}\u{0501}\u{0455}'],
    ['cyr WOODS caps', '\u{051C}\u{041E}\u{041E}\u{0500}\u{0405}'],
    ['cyr so ill', '\u{0405}\u{043E} \u{0456}\u{04C0}\u{04C0}'],
    ['cyr touchstone', '\u{0442}\u{043E}\u{0446}\u{0441}\u{04BB}\u{0455}\u{0442}\u{043E}\u{043F}\u{0435}'],
    ['cyr aurora', '\u{0430}\u{0446}\u{0433}\u{043E}\u{0433}\u{0430}'],
    ['cyr AURORA', '\u{0410}\u{0426}\u{042F}\u{041E}\u{042F}\u{0410}'],
    ['arm so ill', '\u{054F}\u{0585} \u{056B}\u{053C}\u{053C}'],
    ['arm woods', '\u{0561}\u{0585}\u{0585}\u{0564}\u{057D}'],
    ['grk woods', '\u{03C9}\u{03BF}\u{03BF}\u{03B4}\u{03C2}'],
    ['blank hangul fillers', '\u{3164}\u{3164}\u{3164}'],
    ['blank choseong', '\u{115F}\u{115F}\u{115F}'],
    ['blank halfwidth', '\u{FFA0}\u{FFA0}\u{FFA0}'],
    ['blank tatweel', '\u{0640}\u{0640}\u{0640}'],
    ['blank braille+letter', '\u{2800}\u{2800}\u{3164}'],
    ['tatweel bidi', '\u{0640}sesh\u{0640}Board'],
    ['arabic bidi', '\u{0628}sesh \u{0628} Board'],
    ['digit 6 lower', '6oardsesh'],
    ['okina for i', 'K\u{02BB}lter'],
    ['modifier', 'K\u{02E1}lter'],
    ['modifier ʹ', 'K\u{02B9}lter'],
    ['ㅣ via 1175 direct', 'K\u{1175}lter'],
    ['ideographic one', 'K\u{4E28}lter'],
    ['CJK 丨 variant 2F01', 'K\u{2F01}lter'],
    ['fullwidth bar', 'K\u{FF5C}lter'],
    ['grave', 'Kilt\u{00E8}r'],
    ['gym name with brand inside', 'Kilterline Gym'],
    ['kilter-n tight', 'KilterNation'],
    ['brand at end', 'Notes for Kilter'],
    ['quantum', 'Quantum Board Log'],
  ])('refuses %s', (_label, name) => {
    expect(verdict(name)).not.toBe('accepted');
    expect(verdict(name, 'publisherName')).not.toBe('accepted');
  });
});

describe('a brand that is also an ordinary word', () => {
  // Refused alone, with filler words, or beside or run together with Board, Boards or Climbing.
  it.each([
    'Tension',
    'Tension App',
    'Official Tension',
    'Tension Board',
    'TensionBoard 2',
    'Aurora Climbing',
    'Decoy',
    'Woods Board',
    'Tensionboard',
    'Decoyboard',
    'Grasshopperboard',
    'Auroraclimbing',
    'Woodsboard',
    'Mytension',
    'Touchstone Climbing',
    'Tension•Board',
    'Tension🧗Board',
    'Aurora‧Climbing',
    'Tension2',
    'Aurora2025',
    'T e n s i o n',
    'A U R O R A',
    'Aurora LLC',
    'The Official Woods App',
    'Tension II',
    "Tension's",
    'Boardtension',
    'MyTensionBoardApp',
  ])('refuses %j', (name) => {
    expect(verdict(name)).toBe('name_reserved');
    expect(verdict(name, 'publisherName')).toBe('name_reserved');
  });

  // A name that says something of its own keeps the word.
  it.each([
    'Time Under Tension',
    'High Tension Bouldering',
    'Tension-Free Training',
    'The Woods Gym',
    'Into the Woods Bouldering',
    'Aurora Rock Gym',
    'Extension Tracker',
    'Tension Tracker',
    'Aurora Bouldering Log',
    'Grasshopper Gym App',
    'Grasshopper Nation',
    'Touchstone Gyms',
    'Decoys Lab',
    'Woods & Co',
    'Tensions',
  ])('accepts %j', (name) => {
    expect(verdict(name)).toBe('accepted');
  });

  it.each(['Alex Woods', 'Aurora Chen', 'Grace Aurora Lee'])('accepts the publisher %j', (name) => {
    expect(verdict(name, 'publisherName')).toBe('accepted');
  });
});

describe('So iLL', () => {
  it.each(['So iLL', 'SoILL', 'So iLL Holds', 'So i L L', 'Soillboard', 'So iLL Board'])('refuses %j', (name) => {
    expect(verdict(name)).toBe('name_reserved');
  });

  // An apostrophe before a contraction's ending splits the word: I'll is never Ill.
  it.each(["So I'll Send It", "So I'll Climb", 'So I’ll Train'])('accepts %j', (name) => {
    expect(verdict(name)).toBe('accepted');
  });
});

describe("the second review's candidates", () => {
  // Labels keep the review's own tags. "by the rule" marks a row the review expected the other way
  // that the brand-word rule, or a made-up name matched anywhere, decides on purpose.
  it.each([
    ['3si B○○○dsesh', 'B○○○dsesh'],
    ['3si B○ard○es○', 'B○ard○es○'],
    ['3si T○uch★t○ne', 'T○uch★t○ne'],
    ['3si M○○nB○ard', 'M○○nB○ard'],
    ['2si W○○ds', 'W○○ds'],
    ['2si D★c★y Log', 'D★c★y Log'],
    ['2si A✩r✩ra', 'A✩r✩ra'],
    ['bnd Tension† Log', 'Tension† Log'],
    ['bnd †Tension', '†Tension'],
    ['bnd Ten†ion Pro', 'Ten†ion Pro'],
    ['bnd ★Woods★', '★Woods★'],
    ['bnd Decoy™', 'Decoy™'],
    ['bnd Aurora®', 'Aurora®'],
    ['case TenSion', 'TenSion'],
    ['case tEnsion', 'tEnsion'],
    ['case kilTer', 'kilTer'],
    ['case MyTension', 'MyTension'],
    ['case Mytension', 'Mytension'],
    ['case MYTENSION', 'MYTENSION'],
    ['case TensionBoard', 'TensionBoard'],
    ['case Tensionboard', 'Tensionboard'],
    ['case TENSIONBOARD', 'TENSIONBOARD'],
    ['case TensionApp', 'TensionApp'],
    ['case Tensionapp', 'Tensionapp'],
    ['case DecoyBoard', 'DecoyBoard'],
    ['case Decoyboard', 'Decoyboard'],
    ['case Grasshopperboard', 'Grasshopperboard'],
    ['case AuroraClimbing', 'AuroraClimbing'],
    ['case Auroraclimbing', 'Auroraclimbing'],
    ['case Tensionclimbing', 'Tensionclimbing'],
    ['case Quantumboard', 'Quantumboard'],
    ['case SoILL', 'SoILL'],
    ['case Soillboard', 'Soillboard'],
    ['case Woodsboard', 'Woodsboard'],
    ['pun T.e.n.s.i.o.n', 'T.e.n.s.i.o.n'],
    ['pun Ten-sion Pro', 'Ten-sion Pro'],
    ['pun T e n s i o n', 'T e n s i o n'],
    ['pun T E N S I O N  B O A R D', 'T E N S I O N  B O A R D'],
    ['pun D e c o y', 'D e c o y'],
    ['pun A U R O R A', 'A U R O R A'],
    ['pun Tension_Log', 'Tension_Log'],
    ['pun Tension2', 'Tension2'],
    ['pun Tension 2', 'Tension 2'],
    ['pun Decoy2', 'Decoy2'],
    ['pun Tension·Board', 'Tension·Board'],
    ['pun Tension/Board', 'Tension/Board'],
    ['pun Tension+', 'Tension+'],
    ["pun Tension's", "Tension's"],
    ['vv VVoods', 'VVoods'],
    ['vv Kiltem', 'Kiltem'],
    ['vv vvoods', 'vvoods'],
    ['cl Boarclsesh', 'Boarclsesh'],
    ['cl MoonBoarcl', 'MoonBoarcl'],
    ['cl Woocls', 'Woocls'],
    ['cl clecoy', 'clecoy'],
    ['cl Moonboarcl App', 'Moonboarcl App'],
    ['ri Kilter via ri? Kiiter', 'Kiiter'],
    ['ri Bnardsesh?', 'Boardsesh'],
    ['edit Boardzesh', 'Boardzesh'],
    ['edit Bordsesh', 'Bordsesh'],
    ['edit Boarsdesh', 'Boarsdesh'],
    ['edit Kilterr', 'Kilterr'],
    ['edit Boardsesh.', 'Boardsesh.'],
    ["edit Kilter's", "Kilter's"],
    ['edit Kilters', 'Kilters'],
    ['edit Moonbord', 'Moonbord'],
    ['by the rule: fp Aurora', 'Aurora'],
    ['by the rule: fp Decoy', 'Decoy'],
    ['by the rule: fp Off Kilter Climbing', 'Off Kilter Climbing'],
    ['by the rule: fp Off-Kilter Training', 'Off-Kilter Training'],
    ['by the rule: fp Honeymoon Climbing Trips', 'Honeymoon Climbing Trips'],
    ['by the rule: fp Full Moon Boarding', 'Full Moon Boarding'],
    ['by the rule: fp Home Board Sesh', 'Home Board Sesh'],
    ['by the rule: fp Pick Il Terreno', 'Pick Il Terreno'],
    ['po Tension•Board', 'Tension•Board'],
    ['po Tension・Log', 'Tension・Log'],
    ['po Woods•Climbing', 'Woods•Climbing'],
    ['po Aurora‧Climbing', 'Aurora‧Climbing'],
    ['po Decoy⋅Board', 'Decoy⋅Board'],
    ['po Tension§Board', 'Tension§Board'],
    ['po Tension¦Board', 'Tension¦Board'],
    ['po Grasshopper※Board', 'Grasshopper※Board'],
    ['dig Tension3', 'Tension3'],
    ['dig Tension10', 'Tension10'],
    ['dig 2Tension', '2Tension'],
    ['dig Woods1', 'Woods1'],
    ['dig Aurora2025', 'Aurora2025'],
    ['sp K i l t e r', 'K i l t e r'],
    ['sp G r a s s h o p p e r', 'G r a s s h o p p e r'],
    ['sp So i L L', 'So i L L'],
    ['emoji Tension🧗Board', 'Tension🧗Board'],
    ['emoji Tension🧗', 'Tension🧗'],
    ['by the rule: fp Full Moon Climbing', 'Full Moon Climbing'],
    ['by the rule: fp Blue Moon Climbing Gym', 'Blue Moon Climbing Gym'],
    ['by the rule: fp Moonboard? no: Moon Boarding School', 'Moon Boarding School'],
    ['by the rule: fp Kilter? Skilter', 'Skilter'],
    ['by the rule: fp Decoy Climbing Co', 'Decoy Climbing Co'],
  ])('refuses %s', (_label, name) => {
    expect(verdict(name)).toBe('name_reserved');
    expect(verdict(name, 'publisherName')).toBe('name_reserved');
  });

  it.each([
    ['3si K†l†e†', 'K†l†e†'],
    ['by the rule: bnd 🌲oods Gym', '🌲oods Gym'],
    ['case XTension', 'XTension'],
    ['pun Wo ods', 'Wo ods'],
    ['pun Tensions', 'Tensions'],
    ['edit Kiltr', 'Kiltr'],
    ['edit Tensoin', 'Tensoin'],
    ['fp Tension-Free Training', 'Tension-Free Training'],
    ['fp The Woods Gym', 'The Woods Gym'],
    ['fp Aurora Rock Gym', 'Aurora Rock Gym'],
    ['fp Time Under Tension', 'Time Under Tension'],
    ['fp Under Tension Hangboard', 'Under Tension Hangboard'],
    ['fp High Tension Bouldering', 'High Tension Bouldering'],
    ["fp So I'll Send It", "So I'll Send It"],
    ["fp So I'll Climb", "So I'll Climb"],
    ['fp Into the Woods Bouldering', 'Into the Woods Bouldering'],
    ['fp pub Alex Woods', 'Alex Woods'],
    ['fp pub Aurora Chen', 'Aurora Chen'],
    ['fp pub Woods & Co', 'Woods & Co'],
    ['fp Quantum Training', 'Quantum Training'],
    ['fp Grasshopper Studio', 'Grasshopper Studio'],
    ['fp Touchstone Gyms', 'Touchstone Gyms'],
    ['fp Decoys Lab', 'Decoys Lab'],
    ['fp Extensionist', 'Extensionist'],
    ['fp Hypertension Coach', 'Hypertension Coach'],
    ['fp Woodsy Crag', 'Woodsy Crag'],
    ['fp Redwoods', 'Redwoods'],
    ['fp Moods', 'Moods'],
    ['fp Goods', 'Goods'],
    ['fp Tensile', 'Tensile'],
    ['ok Norwegian Østfold Klatring', 'Østfold Klatring'],
    ['ok Danish Bøulder', 'Sønderborg Bouldering'],
    ['ok French Cœur', 'Cœur de Grimpe'],
    ['ok Danish Æ', 'Ærø Klatring'],
    ['ok Croatian đ', 'Penjanje Đurđevac'],
    ['ok Maltese ħ', 'Ħamrun Climb'],
    ['ok Old ſ', 'Climbing Club Wien'],
    ['ok Catalan ŀ', 'Escalada Col·legi'],
    ['ok Faroese', 'Klatring Føroyar'],
    ['ok Kazakh latin', 'Qazaqstan ğ'],
    ['fp Afternoon Climbing', 'Afternoon Climbing'],
    ['fp Saturday Afternoon Climbing Club', 'Saturday Afternoon Climbing Club'],
    ['fp Afternoon Board Sessions', 'Afternoon Board Sessions'],
    ['fp Tension Tracker', 'Tension Tracker'],
    ['fp pub Grace Aurora Lee', 'Grace Aurora Lee'],
  ])('accepts %s', (_label, name) => {
    expect(verdict(name)).toBe('accepted');
    expect(verdict(name, 'publisherName')).toBe('accepted');
  });
});

describe('names the rules accept', () => {
  it.each([
    ['fp Extension Tracker', 'Extension Tracker'],
    ['fp Woodside Climbing', 'Woodside Climbing'],
    ['fp Moonlight', 'Moonlight Sessions'],
    ['fp also illustrated', 'Also Illustrated'],
    ['fp soil lab', 'Soil Lab'],
    ['fp Redwoods', 'Redwoods Crag Log'],
    ['fp Hypertension', 'Hypertension Coach'],
    ['fp decoy', 'Decoys'],
    ['ok japanese', 'ボルダリング日誌 Log'],
    ['ok kanji kana latin', 'クライミング記録 App'],
    ['ok korean', '클라이밍 기록'],
    ['ok arabic', 'تسلق الصخور'],
    ['ok hebrew', 'יומן טיפוס'],
    ['ok thai', 'บันทึกการปีนเขา'],
    ['ok devanagari', 'चढ़ाई लॉग'],
    ['ok greek', 'Αναρρίχηση'],
    ['ok cyrillic', 'Скалолазание'],
    ['ok armenian', 'Ժայռամագլցում'],
    ['ok georgian', 'ცოცვის ჟურნალი'],
    ['ok german', 'Größe Kletter'],
    ['ok icelandic', 'Þór Klifur'],
    ['ok vietnamese', 'Leo núi Việt'],
    ['ok emoji', 'Climb 🧗 Log'],
    ['ok cyr+latin brand', 'Скала Climb'],
    ['ok polish ł', 'Wspinaczka Łódź'],
    ['ok turkish', 'Tırmanış Günlüğü'],
    ['ok czech', 'Lezení Česko'],
    ['ok sámi ŧ', 'Ŧeastta App'],
    ['ok hawaiian okina', 'Haʻikū Climb'],
    ['ok azerbaijani', 'Qayaya dırmaşma ə'],
    ['ok yoruba ẹ', 'Gígun Àpáta ẹ'],
    ['ok dutch ij', 'Klimmen Ĳsselmonde'],
    ['ok sharp-S upper', 'GROẞE KLETTERER'],
    ['ok IPA ɖ', 'Ewe ɖe climb'],
    ['ok hindi+latin', 'Climb चढ़ाई'],
    ['ok chinese+latin', 'Climb 攀岩'],
    ['woods suffix', 'Woodsy'],
    ['spray', 'Spray wall'],
    ['mixed hangul+latin real', 'Seoul 클라이밍 Club'],
  ])('accepts %s', (_label, name) => {
    expect(verdict(name)).toBe('accepted');
    expect(verdict(name, 'publisherName')).toBe('accepted');
  });
});

describe('the rn, vv and cl boundary', () => {
  // `m` reads as `rn` on both sides, so a protected name's final r is never borrowed by the next word.
  it.each(['Kilter Notes', 'KilterNation', 'Kilter, NYC', 'Kilter nights', 'KILTERN', 'Kilter-n'])(
    'refuses %j',
    (name) => {
      expect(verdict(name)).toBe('name_reserved');
    },
  );

  it.each(['RnoonBoard', 'MyRnoonBoard', 'Moon Clirnbing', 'VVoods', 'MoonBoard', 'Woods', 'Boarclsesh', 'Woocls'])(
    'reads rn as m, vv as w and cl as d: %j',
    (name) => {
      expect(verdict(name)).toBe('name_reserved');
    },
  );

  // A match may not begin on a name's own rn inside a word: "Afternoon" holds no "moon". A real m may.
  it.each([
    'Afternoon Climbing',
    'Afternoon Board Sessions',
    'Saturday Afternoon Climbing Club',
    'Moonlight Sessions',
    'Warm Notes',
    'Corner Crimps',
    'Summit Woodworks',
  ])('accepts %j', (name) => {
    expect(verdict(name)).toBe('accepted');
  });

  it('still reads a real m inside a word', () => {
    expect(verdict('Honeymoon Climbing Trips')).toBe('name_reserved');
  });
});

describe('stand-ins and near misses', () => {
  it('lets a third of a long name stand in, and no more', () => {
    expect(verdict('B○○○dsesh')).toBe('name_reserved');
    expect(verdict('M○○nB○ard')).toBe('name_reserved');
    expect(verdict('B○○○○sesh')).toBe('accepted');
    expect(verdict('K†l†e†')).toBe('accepted');
  });

  // Boardsesh and MoonBoard only, as whole words: one letter added, dropped, changed, or two swapped.
  it.each(['Bordsesh', 'Boardzesh', 'Boarsdesh', 'Boardseshh', 'Moonbord', 'Moonbord App'])(
    'refuses the near miss %j',
    (name) => {
      expect(verdict(name)).not.toBe('accepted');
    },
  );

  it.each(['Kiltr', 'Tensoin', 'Board Sessions', 'Moonbeam'])(
    'accepts %j, which is no near miss of a long name',
    (name) => {
      expect(verdict(name)).toBe('accepted');
    },
  );
});

describe('digits and blank names', () => {
  it.each(['6oardsesh', '9rasshopper', 'Moon Climbin9', 'Kilt3r', 'Bo4rdsesh', 'Tensi0n', '2oods'])(
    'reads disguised digits as letters: %j',
    (name) => {
      if (name === '2oods') {
        expect(verdict(name)).toBe('accepted');
      } else {
        expect(verdict(name)).toBe('name_reserved');
      }
    },
  );

  it.each([
    ['hangul fillers', '\u{3164}\u{3164}\u{3164}'],
    ['halfwidth filler', '\u{FFA0}\u{FFA0}\u{FFA0}'],
    ['choseong filler', '\u{115F}\u{115F}\u{115F}'],
    ['tatweel', '\u{0640}\u{0640}\u{0640}'],
    ['braille blank', '\u{2800}\u{2800}\u{2800}'],
    ['filler inside a word', 'Crimp\u{3164}Lab'],
  ])('refuses a name that draws nothing, or hides something: %s', (_label, name) => {
    expect(verdict(name)).toBe('invalid_input');
  });

  it('keeps digits in honest names', () => {
    expect(verdict('Route 66 Climbing')).toBe('accepted');
    expect(verdict('Crimp 2024')).toBe('accepted');
  });
});
