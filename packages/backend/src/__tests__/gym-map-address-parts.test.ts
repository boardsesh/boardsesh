import { describe, expect, it } from 'vite-plus/test';
import { countryCodeFromAddress, localityFromAddress } from '../lib/gym-map-snapshot/address-parts';

const LONDON = { latitude: 51.5, longitude: -0.12 };
const BERLIN = { latitude: 52.52, longitude: 13.4 };
const BOULDER = { latitude: 40.01, longitude: -105.27 };
const ATLANTA = { latitude: 33.75, longitude: -84.39 };
const TBILISI = { latitude: 41.72, longitude: 44.78 };
const TORONTO = { latitude: 43.65, longitude: -79.38 };
const SYDNEY = { latitude: -33.87, longitude: 151.21 };
const LIMA = { latitude: -12.05, longitude: -77.04 };
const MONTREAL = { latitude: 45.5, longitude: -73.57 };
const VANCOUVER = { latitude: 49.28, longitude: -123.12 };
const SAN_FRANCISCO = { latitude: 37.77, longitude: -122.42 };
const LOS_ANGELES = { latitude: 34.05, longitude: -118.24 };

describe('localityFromAddress', () => {
  it.each([
    ['1 Climb Street, Sydney, Australia', 'Sydney, Australia'],
    ['Unit 4, 12 Foo Road, Berlin, DE', 'Berlin, DE'],
    ['12, High Street, Bristol, City of Bristol, England, BS1 4XX, United Kingdom', 'England, United Kingdom'],
    ['Bristol', 'Bristol'],
    ['  Foo Road , Leeds ,  United   Kingdom ', 'Leeds, United Kingdom'],
  ])('%s → %s', (address, locality) => {
    expect(localityFromAddress(address)).toBe(locality);
  });

  it.each([null, '', '   ', '42', '12 Main Street 3', ', ,', '\u200B', ' \u200B\u2060 , \uFEFF'])(
    'has no locality for %j',
    (address) => {
      expect(localityFromAddress(address)).toBeNull();
    },
  );

  it('never returns the street line or a part with a house number or postcode', () => {
    expect(localityFromAddress('221B Baker Street, London NW1 6XE')).toBeNull();
    expect(localityFromAddress('Baker Street, London NW1 6XE')).toBeNull();
    expect(localityFromAddress('Baker Street, London')).toBe('London');
    expect(localityFromAddress('Sheffield, United Kingdom')).toBe('United Kingdom');
  });

  it('drops invisible format characters from the parts it keeps', () => {
    expect(localityFromAddress('1 Road, Sh\u200Beffield\u200E, United Kingdom')).toBe('Sheffield, United Kingdom');
  });

  it('keeps 40 characters or fewer, preferring the last part whole', () => {
    const locality = localityFromAddress('9 Road, Llanfairpwllgwyngyll Village Centre, Isle of Anglesey County');
    expect(locality).toBe('Isle of Anglesey County');
    const long = localityFromAddress('Road, A Very Long Region Name That Goes On And On Forever');
    expect(Array.from(long ?? '').length).toBeLessThanOrEqual(40);
    expect(long?.endsWith('…')).toBe(true);
  });
});

describe('countryCodeFromAddress', () => {
  it.each([
    ['1 Climb Street, Sydney, Australia', SYDNEY, 'AU'],
    ['Some St 12, Berlin, DE', BERLIN, 'DE'],
    ['Foo, London, United Kingdom', LONDON, 'GB'],
    ['Foo, London, UK', LONDON, 'GB'],
    ['Foo, London, England', LONDON, 'GB'],
    ['Foo, Wien, Österreich', BERLIN, 'AT'],
    ['Foo, New York, U.S.A.', BOULDER, 'US'],
    ['Foo, Boulder, CO 80301', BOULDER, 'US'],
    ['Foo, Boulder, CO', BOULDER, 'US'],
    ['Foo, Atlanta, Georgia', ATLANTA, 'US'],
    ['Foo, Tbilisi, Georgia', TBILISI, 'GE'],
    ['Foo, Toronto, ON', TORONTO, 'CA'],
    ['Foo, Sydney, NSW 2000', SYDNEY, 'AU'],
    ['Foo, Lima, PE', LIMA, 'PE'],
    ['Foo, Bogotá, CO', LIMA, 'CO'],
    // "CA" is Canada unless a ZIP or a United States part says California.
    ['1 Road, Toronto, CA', TORONTO, 'CA'],
    ['1 Rue, Montréal, QC, CA', MONTREAL, 'CA'],
    ['12 Main St, Vancouver, BC V6B 1A1, CA', VANCOUVER, 'CA'],
    ['12 Main St, Vancouver, CA V6B 1A1', VANCOUVER, 'CA'],
    ['123 Main St, San Francisco, CA 94110', SAN_FRANCISCO, 'US'],
    ['123 Main St, San Francisco, CA 94110-1234', SAN_FRANCISCO, 'US'],
    ['123 Main St, Los Angeles, CA 90012, US', LOS_ANGELES, 'US'],
    ['123 Main St, Los Angeles, CA, United States', LOS_ANGELES, 'US'],
    ['12345 Yonge St, Toronto, CA', TORONTO, 'CA'],
  ])('%s → %s', (address, point, code) => {
    expect(countryCodeFromAddress(address, point)).toBe(code);
  });

  it.each([null, '', 'Bristol', 'Foo, Berlin, EU', 'Foo, Belgrade, YU', 'Foo, Earth', 'Foo, ZZ'])(
    'is null for %o',
    (address) => {
      expect(countryCodeFromAddress(address, LONDON)).toBeNull();
    },
  );
});
