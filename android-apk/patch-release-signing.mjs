import fs from 'node:fs';

const gradlePath = process.argv[2] || 'android/app/build.gradle';
const versionCode = process.argv[3] || '610';
const versionName = process.argv[4] || '6.1.0';
const enableReleaseSigning = process.argv[5] === 'release';
const storeTarget = (process.argv[6] || 'direct').toLowerCase();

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
  '    implementation "com.google.guava:guava:32.1.3-android"',
  '    implementation "androidx.core:core-splashscreen:1.0.1"'
].join('\n');


// Strictly strip any default/transitive ad network, advertising-ID, or tracking libraries (Amazon Appstore Policy)
const stripAdLibrariesBlock = [
  'configurations.all {',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-ads\'',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-ads-lite\'',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-ads-base\'',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-ads-identifier\'',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-measurement\'',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-measurement-api\'',
  '    exclude group: \'com.google.android.gms\', module: \'play-services-measurement-sdk\'',
  '    exclude group: \'com.google.ads.mediation\'',
  '    exclude group: \'com.google.android.ump\'',
  '    exclude group: \'com.facebook.android\'',
  '    exclude group: \'com.applovin\'',
  '    exclude group: \'com.unity3d.ads\'',
  '    exclude group: \'com.ironsource.sdk\'',
  '    exclude group: \'com.vungle\'',
  '    exclude group: \'com.chartboost\'',
  '    exclude group: \'com.inmobi.monetization\'',
  '    exclude group: \'com.startapp\'',
  '    exclude group: \'com.flurry.android\'',
  '    exclude group: \'com.tapjoy\'',
  '    exclude group: \'com.adcolony\'',
  '    exclude group: \'com.fyber\'',
  '    exclude group: \'com.mopub\'',
  '    exclude group: \'com.bytedance.sdk\'',
  '    exclude group: \'com.pangle.global\'',
  '    exclude group: \'com.google.firebase\', module: \'firebase-analytics\'',
  '    exclude group: \'com.google.firebase\', module: \'firebase-measurement-connector\'',
  '}',
  ''
].join('\n');

if (!text.includes('play-services-ads-identifier')) {
  text = text.replace(/dependencies\s*\{/, `${stripAdLibrariesBlock}\ndependencies {`);
}


// Inject 100% Free Open-Source Vosk Offline Wake-Word SDK (Apache 2.0, Zero Ads, Zero API Keys)
const voskDeps = [
  '    implementation "net.java.dev.jna:jna:5.13.0@aar"',
  '    implementation("com.alphacephei:vosk-android:0.3.47") {',
  '        exclude group: "net.java.dev.jna", module: "jna"',
  '    }'
].join('\n');

if (storeTarget !== 'amazon' && !text.includes('com.alphacephei:vosk-android')) {
  text = text.replace(/dependencies\s*\{/, `dependencies {\n${voskDeps}`);
}

if (!text.includes('androidx.media3:media3-exoplayer')) {
  text = text.replace(/dependencies\s*\{/, `dependencies {\n${media3Deps}`);
}

if (enableReleaseSigning) {
  // 1. Patch buildTypes { release { ... } } FIRST so regex never hits signingConfigs.release
  if (!text.includes('signingConfig signingConfigs.release')) {
    text = text.replace(
      /(buildTypes\s*\{\s*release\s*\{)/,
      '$1\n            signingConfig signingConfigs.release'
    );
  }

  // 2. Insert signingConfigs block above buildTypes
  const signingBlock = [
    '    def ksPropsFile = rootProject.file("keystore.properties")',
    '    def ksProps = new Properties()',
    '    if (ksPropsFile.exists()) {',
    '        ksPropsFile.withInputStream { ksProps.load(it) }',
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
}

fs.writeFileSync(gradlePath, text, 'utf8');
console.log(`Patched ${gradlePath}: versionName=${versionName}, versionCode=${versionCode}, storeTarget=${storeTarget}, media3=true, vosk=${storeTarget !== 'amazon'}, releaseSigning=${enableReleaseSigning}`);
