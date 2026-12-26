const fs = require('node:fs');
const path = require('node:path');
const { createRunOncePlugin, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const { default: withSecureStore } = require('expo-secure-store/app.plugin');

// expo-secure-store as it is, and one folder more that may move to a new Android phone.
//
// The list of a climber's videos and its small stills, `Paths.document/attempt-index` in JS. It follows them to a
// new phone, but only when the phones are set up side by side. In Google's backup it would push the app over the
// 25 MB that Android allows, and Android then saves nothing of the app at all.
const FOLDER = 'attempt-index/';

// expo-secure-store's own rules, which let nothing but preferences through. Ours are the same files plus one line,
// so its exclusions stay whatever a new version of it makes of them.
const RULES = [
  // Android 12 and newer.
  {
    attribute: 'android:dataExtractionRules',
    file: 'secure_store_data_extraction_rules',
    closing: '</device-transfer>',
  },
  // Android 9 to 11, which know `requireFlags`. Android 7 and 8 ignore it, so they keep expo-secure-store's file.
  { attribute: 'android:fullBackupContent', file: 'secure_store_backup_rules', closing: '</full-backup-content>' },
];
const EXTRACTION_RULES_NAME = 'boardsesh_data_extraction_rules';
const BACKUP_RULES_NAME = 'boardsesh_backup_rules';
const NAMES = { 'android:dataExtractionRules': EXTRACTION_RULES_NAME, 'android:fullBackupContent': BACKUP_RULES_NAME };

function readSecureStoreRules(file) {
  const root = path.dirname(require.resolve('expo-secure-store/package.json'));
  return fs.readFileSync(path.join(root, 'android', 'src', 'main', 'res', 'xml', `${file}.xml`), 'utf8');
}

function addLineBefore(xml, closing, line) {
  const at = xml.indexOf(closing);
  if (at < 0 || xml.indexOf(closing, at + 1) >= 0) {
    throw new Error(
      `with-secure-store-and-attempt-transfer: expected exactly one ${closing} in expo-secure-store's rules`,
    );
  }
  const start = xml.lastIndexOf('\n', at) + 1;
  return `${xml.slice(0, start)}${line}\n${xml.slice(start)}`;
}

/** The files to write below `res`, by their path there. */
function buildRuleFiles(read = readSecureStoreRules) {
  const [extraction, backup] = RULES.map((rules) => read(rules.file));
  return {
    [`xml/${EXTRACTION_RULES_NAME}.xml`]: addLineBefore(
      extraction,
      RULES[0].closing,
      `    <include domain="file" path="${FOLDER}"/>`,
    ),
    [`xml/${BACKUP_RULES_NAME}.xml`]: backup,
    [`xml-v28/${BACKUP_RULES_NAME}.xml`]: addLineBefore(
      backup,
      RULES[1].closing,
      `  <include domain="file" path="${FOLDER}" requireFlags="deviceToDeviceTransfer"/>`,
    ),
  };
}

/**
 * Puts our rules in place of expo-secure-store's. It throws for any other rules: somebody else then has a say in
 * what leaves the phone, and both have to be read together.
 *
 * @param {{ manifest: { application?: Array<{ $?: Record<string, string> }> } }} androidManifest
 * @returns {typeof androidManifest}
 */
function applyRules(androidManifest) {
  const application = androidManifest.manifest.application?.[0];
  if (!application) {
    throw new Error('with-secure-store-and-attempt-transfer: AndroidManifest has no <application> element');
  }
  const attributes = { ...application.$ };
  for (const { attribute, file } of RULES) {
    const ours = `@xml/${NAMES[attribute]}`;
    if (attributes[attribute] !== `@xml/${file}` && attributes[attribute] !== ours) {
      throw new Error(
        `with-secure-store-and-attempt-transfer: ${attribute} is ${attributes[attribute] ?? 'not set'}. ` +
          "These have to be expo-secure-store's own rules.",
      );
    }
    attributes[attribute] = ours;
  }
  application.$ = attributes;
  return androidManifest;
}

function withSecureStoreAndAttemptTransfer(config) {
  const withManifest = withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = applyRules(modConfig.modResults);
    return modConfig;
  });
  const withFiles = withDangerousMod(withManifest, [
    'android',
    async (modConfig) => {
      const resources = path.join(modConfig.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res');
      for (const [name, contents] of Object.entries(buildRuleFiles())) {
        const file = path.join(resources, name);
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, contents);
      }
      return modConfig;
    },
  ]);
  // Last, because what is added last runs first, and its rules have to be there by then.
  return withSecureStore(withFiles);
}

module.exports = createRunOncePlugin(
  withSecureStoreAndAttemptTransfer,
  'with-secure-store-and-attempt-transfer',
  '1.0.0',
);
module.exports.applyRules = applyRules;
module.exports.buildRuleFiles = buildRuleFiles;
