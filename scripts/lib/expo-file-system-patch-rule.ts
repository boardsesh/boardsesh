// Only background downloads may classify a URLSession decoding error as a suspension (#7987).
export const expoFileSystemPatchRule = {
  package: 'expo-file-system',
  file: 'ios/FileSystemDownloadTask.swift',
  sentinels: [
    'if nsError.domain == NSURLErrorDomain, nsError.code == NSURLErrorCannotDecodeRawData,\n' +
      '       session.configuration.identifier != nil {\n' +
      '      promise.reject("NSURLErrorCannotDecodeRawData", failure.reason)',
  ],
  patchedKey: 'expo-file-system@58.0.18',
};
