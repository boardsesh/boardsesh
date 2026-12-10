import type { VideoTranscodeResult } from '../../../modules/video-transcode-spike/src';

/** Decimal MB/Mbps, matching the hosting model. Includes audio/container bytes. */
export function summarizeTranscode(result: VideoTranscodeResult, uploadMbps = 5) {
  if (!Number.isFinite(uploadMbps) || uploadMbps <= 0) throw new Error('Upload speed must be positive');
  const sourceUploadSeconds = (result.source.bytes * 8) / (uploadMbps * 1_000_000);
  const outputUploadSeconds = (result.output.bytes * 8) / (uploadMbps * 1_000_000);
  return {
    sourceMB: result.source.bytes / 1_000_000,
    outputMB: result.output.bytes / 1_000_000,
    outputMbps: (result.output.bytes * 8) / (result.output.durationSeconds * 1_000_000),
    reductionPercent: (1 - result.output.bytes / result.source.bytes) * 100,
    sourceUploadSeconds,
    outputUploadSeconds,
    exportPlusUploadSeconds: result.elapsedSeconds + outputUploadSeconds,
    secondsSaved: sourceUploadSeconds - result.elapsedSeconds - outputUploadSeconds,
  };
}

/** An explicit allowlist prevents local file paths/names entering shared evidence. */
export function transcodeReport(result: VideoTranscodeResult, sourceKind: 'synthetic' | 'selected') {
  const metadata = (clip: VideoTranscodeResult['source']) => ({
    durationSeconds: clip.durationSeconds,
    bytes: clip.bytes,
    width: clip.width,
    height: clip.height,
    videoCodec: clip.videoCodec,
    audioCodec: clip.audioCodec,
  });
  return {
    schemaVersion: 1,
    recordedAt: new Date().toISOString(),
    sourceKind,
    preset: result.preset,
    source: metadata(result.source),
    output: metadata(result.output),
    elapsedSeconds: result.elapsedSeconds,
    exportElapsedSeconds: result.exportElapsedSeconds,
    simulator: result.simulator,
    deviceModel: result.deviceModel,
    osVersion: result.osVersion,
    thermalStateBefore: result.thermalStateBefore,
    thermalStateAfter: result.thermalStateAfter,
    assumptions: { uploadMbps: 5, exportPresetControlsBitrate: false, pickerTimeIncluded: false },
    estimatesAt5Mbps: summarizeTranscode(result),
  };
}
