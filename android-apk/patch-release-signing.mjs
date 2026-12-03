import fs from 'node:fs';

const gradlePath = process.argv[2] || 'android/app/build.gradle';
const versionCode = process.argv[3] || '560';
const versionName = process.argv[4] || '5.6.0';
const enableReleaseSigning = process.argv[5] === 'release';

let text = fs.readFileSync(gradlePath, 'utf8');

text = text.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
text = text.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);

if (enableReleaseSigning) {
  const signingBlock = [
    '    def ksPropsFile = rootProject.file("keystore.properties")',
    '    def ksProps = new Properties()',
    '    if (ksPropsFile.exists()) {',
    '        ksProps.load(new FileInputStream(ksPropsFile))',
    '    }',
    '    signingConfigs {',
    '        release {',
    '            if (ksPropsFile.exists()) {',
    '                storeFile file(ksProps[\'storeFile\'])',
    '                storePassword ksProps[\'storePassword\']',
    '                keyAlias ksProps[\'keyAlias\']',
    '                keyPassword ksProps[\'keyPassword\']',
    '            }',
    '        }',
    '    }',
    ''
  ].join('\n');

  if (!text.includes('signingConfigs {')) {
    text = text.replace('buildTypes {', `${signingBlock}\n    buildTypes {`);
  }
  if (!text.includes('signingConfig signingConfigs.release')) {
    text = text.replace(/release\s*\{/, 'release {\n            signingConfig signingConfigs.release');
  }
}

fs.writeFileSync(gradlePath, text, 'utf8');
console.log(`Patched ${gradlePath}: versionName=${versionName}, versionCode=${versionCode}, releaseSigning=${enableReleaseSigning}`);
