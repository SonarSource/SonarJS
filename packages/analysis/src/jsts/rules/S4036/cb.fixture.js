const cp = require('child_process');
const callback = () => {};
cp.exec('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//      ^^^^^^^^^^
cp.execSync('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//          ^^^^^^^^^^
cp.spawn('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//       ^^^^^^^^^^
cp.spawnSync('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//           ^^^^^^^^^^
cp.execFile('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//          ^^^^^^^^^^
cp.execFileSync('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//              ^^^^^^^^^^

const { exec, execSync, spawn, spawnSync, execFile, execFileSync } = require('child_process');
exec('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//   ^^^^^^^^^^
execSync('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//       ^^^^^^^^^^
spawn('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//    ^^^^^^^^^^
spawnSync('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//        ^^^^^^^^^^
execFile('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//       ^^^^^^^^^^
execFileSync('file.exe');  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//           ^^^^^^^^^^

const command = 'file.exe';
exec(command);  // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
//   ^^^^^^^

cp.exec('./usr/bin/file.exe');
cp.execSync('.\\usr\\bin\\file.exe');
cp.spawn('../usr/bin/file.exe');
cp.spawnSync('..\\usr\\bin\\file.exe');
cp.execFile('/usr/bin/file.exe');
cp.execFileSync('\\usr\\bin\\file.exe');
cp.exec('C:\\usr\\bin\\file.exe');
cp.exec();
cp.exec(12);

const someObject = {
    exec: () => {}
};
someObject.exec('file.exe');

function someFunctionWithScope() {
    function exec() {}
    exec();
}
someFunctionWithScope();

const cleanCommand = './file.exe';
exec(cleanCommand);

// A literal PATH suppresses each child_process API, with and without argument arrays.
cp.exec('git commit', { env: { PATH: '/usr/bin' } }, callback);
cp.execSync('git commit', { env: { PATH: '/usr/bin' } });
cp.spawn('git', ['commit'], { env: { PATH: '/usr/bin' } });
cp.spawnSync('git', { env: { PATH: '/usr/bin' } });
cp.execFile('git', [], { env: { PATH: '/usr/bin' } }, callback);
cp.execFileSync('git', { env: { PATH: '/usr/bin' } });

// Resolve aliases, computed keys, and spreads; the last effective property wins.
const fixedPath = '/usr/bin';
const pathKey = 'PATH';
const fixedEnv = { [pathKey]: fixedPath };
export const fixedOptions = { 'env': fixedEnv };
cp.spawn('git', [], fixedOptions);
cp.spawn('git', [], { ...fixedOptions });
cp.spawn('git', [], { env: { PATH: dynamicPath, ...fixedEnv } });
cp.spawn('git', [], { ...options, env: { ...process.env, PATH: '/usr/bin' } });
cp.spawn('git', [], { env: { PATH: '/usr/bin', ...{ HOME: '/home/user' } } });

// Only resolved arrays establish the three-argument overload.
const args = ['commit'];
cp.spawn('git', args, fixedOptions);
function runWithArguments(args) {
    cp.execFile('git', args, fixedOptions, callback); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
}
cp.spawnSync('git', getArgs(), fixedOptions); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.execFile('git', () => {}, fixedOptions); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [{ env: { PATH: '/usr/bin' } }]); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], {}, fixedOptions); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.exec('which git'); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}

// Missing, dynamic, or potentially overwritten PATH values remain reportable.
cp.spawn('git', [], { env: { HOME: '/home/user' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: 42 } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin', ...process.env } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin' }, ...options }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { ...fixedEnv, [key]: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin', PATH: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { get PATH() { return '/usr/bin'; } } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
let reassignedEnv = fixedEnv;
reassignedEnv = getEnvironment();
cp.spawn('git', [], { env: reassignedEnv }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
const recursiveEnvironment = { ...recursiveEnvironment };
cp.spawn('git', [], { env: recursiveEnvironment }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}

// A conditional assignment does not establish the active options or PATH.
function checkGit(useFixedPath) {
    let options, path;
    if (useFixedPath) {
        options = fixedOptions;
        path = '/usr/bin';
    }
    cp.spawnSync('git', [], options); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
    cp.execSync('git', { env: { PATH: path } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
}
cp.spawnSync('git', getOptions(), fixedOptions); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}

function checkConditionalInitializer(useFixedPath) {
    if (useFixedPath) {
        var options = fixedOptions;
    }
    cp.spawnSync('git', [], options); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
}

runBeforeInitializer();
var hoistedOptions = fixedOptions;
function runBeforeInitializer() {
    cp.spawnSync('git', [], hoistedOptions); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
}
