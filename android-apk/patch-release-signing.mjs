import fs from 'node:fs';

const gradlePath = process.argv[2] || 'android/app/build.gradle';
const versionCode = process.argv[3] || '600';
const versionName = process.argv[4] || '6.0.0';
const enableReleaseSigning = process.argv[5] === 'release';

let text = fs.readFileSync(gradlePath, 'utf8');

text = text.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
text = text.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
if (!text.includes('abortOnError false')) {
  text = text.replace(/android\s*\{/, 'android {\n    lint {\n        abortOnError false\n        checkReleaseBuilds false\n    }');
}

// Inject Android Media3 (ExoPlayer + MediaSessionService + Guava) dependencies once
const media3Deps = [
  '    implementation "androidx.media3:media3-exoplayer:1.4.1"',
  '    implementation "androidx.media3:media3-session:1.4.1"',
  '    implementation "androidx.media3:media3-common:1.4.1"',
  '    implementation "com.google.guava:guava:32.1.3-android"'
].join('\n');

if (!text.includes('androidx.media3:media3-exoplayer')) {
  text = text.replace(/dependencies\s*\{/, `dependencies {\n${media3Deps}`);
}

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
console.log(`Patched ${gradlePath}: versionName=${versionName}, versionCode=${versionCode}, media3=true, releaseSigning=${enableReleaseSigning}`);
