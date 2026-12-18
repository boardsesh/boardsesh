import { describe, it, expect, vi } from 'vitest';
import { applyBleDiagnosticsToScope } from '../sentry';

vi.mock('../../../modules/mobile-diagnostics/src', () => ({ nativeMobileDiagnostics: null }));

describe('applyBleDiagnosticsToScope', () => {
  function makeScope() {
    return { setTag: vi.fn() };
  }

  it('sets each provided tag and stringifies the boolean for filter-friendliness', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, {
      chosenWriteType: 'withoutResponse',
      supportsWriteWithoutResponse: false,
      characteristicProperties: 12,
      maxWriteWithResponse: 512,
      maxWriteWithoutResponse: 185,
    });
    expect(scope.setTag).toHaveBeenCalledWith('ble_chosen_write_type', 'withoutResponse');
    expect(scope.setTag).toHaveBeenCalledWith('ble_supports_without_response', 'false'); // string, not boolean
    expect(scope.setTag).toHaveBeenCalledWith('ble_char_properties', 12);
    expect(scope.setTag).toHaveBeenCalledWith('ble_max_with_response', 512);
    expect(scope.setTag).toHaveBeenCalledWith('ble_max_without_response', 185);
  });

  it('skips fields that are undefined', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, { chosenWriteType: 'withResponse' });
    expect(scope.setTag).toHaveBeenCalledTimes(1);
    expect(scope.setTag).toHaveBeenCalledWith('ble_chosen_write_type', 'withResponse');
  });

  it('clears every BLE tag (sets undefined) when given null', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, null);
    expect(scope.setTag).toHaveBeenCalledTimes(10);
    for (const key of [
      'ble_chosen_write_type',
      'ble_supports_without_response',
      'ble_char_properties',
      'ble_max_with_response',
      'ble_max_without_response',
      'ble_connect_origin',
      'ble_relight_suppressed',
      'ble_mtu',
      'ble_chunk_size',
      'ble_supports_with_response',
    ]) {
      expect(scope.setTag).toHaveBeenCalledWith(key, undefined);
    }
  });

  // #4499 — the zombie reconnect is not reproducible on demand, so these two
  // tags are the only way to see the gate firing in the field.
  it('tags how the connection came to be and whether the re-light was suppressed', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, { connectOrigin: 'restored', implicitRelightSuppressed: true });
    expect(scope.setTag).toHaveBeenCalledWith('ble_connect_origin', 'restored');
    expect(scope.setTag).toHaveBeenCalledWith('ble_relight_suppressed', 'true');
  });

  it('treats the empty connect origin the bridge sends for an unknown link as absent', () => {
    const scope = makeScope();
    applyBleDiagnosticsToScope(scope, { connectOrigin: '', implicitRelightSuppressed: false });
    expect(scope.setTag).toHaveBeenCalledTimes(1);
    expect(scope.setTag).toHaveBeenCalledWith('ble_relight_suppressed', 'false');
  });
});
