import { describe, expect, it } from 'vitest';
import type { VideoTranscodeResult } from '../../../../modules/video-transcode-spike/src';
import { summarizeTranscode, transcodeReport } from '../measurements';

const measured: VideoTranscodeResult = {
  preset: '1080p',
  outputUri: 'file:///private/personal-name.mp4',
  source: {
    durationSeconds: 60,
    bytes: 150_000_000,
    width: 1080,
    height: 1920,
    videoCodec: 'hvc1',
    audioCodec: 'aac ',
  },
  output: { durationSeconds: 60, bytes: 22_500_000, width: 1080, height: 1920, videoCodec: 'avc1', audioCodec: 'aac ' },
  elapsedSeconds: 30,
  exportElapsedSeconds: 29,
  simulator: true,
  deviceModel: 'simulator',
  osVersion: '27.1',
  thermalStateBefore: 'nominal',
  thermalStateAfter: 'nominal',
};

describe('video benchmark evidence', () => {
  it('reproduces the one-minute hosting model with decimal units and export overhead', () => {
    expect(summarizeTranscode(measured)).toEqual({
      sourceMB: 150,
      outputMB: 22.5,
      outputMbps: 3,
      reductionPercent: 85,
      sourceUploadSeconds: 240,
      outputUploadSeconds: 36,
      exportPlusUploadSeconds: 66,
      secondsSaved: 174,
    });
  });

  it('shows slower end-to-end transfer when export time dominates fast Wi-Fi', () => {
    expect(summarizeTranscode(measured, 100).secondsSaved).toBeCloseTo(-19.8);
  });

  it('retains expansion instead of silently claiming every export is smaller', () => {
    expect(
      summarizeTranscode({ ...measured, output: { ...measured.output, bytes: 300_000_000 } }).reductionPercent,
    ).toBe(-100);
  });

  it('keeps simulator/provenance and strips local paths and unexpected metadata', () => {
    const extraMetadata = { ...measured, source: { ...measured.source, filename: 'private.mov' } };
    const report = transcodeReport(extraMetadata, 'synthetic');
    expect(report.simulator).toBe(true);
    expect(report.sourceKind).toBe('synthetic');
    expect(report.assumptions.pickerTimeIncluded).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/private|file:\/\/|filename|outputUri/);
  });

  it.each([0, -1, Infinity, NaN])('rejects invalid upload speed %s', (speed) => {
    expect(() => summarizeTranscode(measured, speed)).toThrow('Upload speed must be positive');
  });
});
