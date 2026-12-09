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

// A literal PATH in the options fixes command lookup for each API.
cp.exec('git commit', { env: { PATH: '/usr/bin:/bin' } });
cp.execSync('git commit', { env: { PATH: '/usr/bin:/bin' } });
cp.spawn('git', ['commit'], { env: { PATH: '/usr/bin:/bin' } });
cp.spawnSync('git', ['commit'], { env: { PATH: '/usr/bin:/bin' } });
cp.execFile('git', ['commit'], { env: { PATH: '/usr/bin:/bin' } });
cp.execFileSync('git', ['commit'], { env: { PATH: '/usr/bin:/bin' } });
spawn('git', { env: { PATH: '/usr/bin' } });
spawnSync('git', { env: { PATH: '/usr/bin' } });
execFile('git', { env: { PATH: '/usr/bin' } }, callback);
execFileSync('git', { env: { PATH: '/usr/bin' } });
exec('git', { env: { PATH: '/usr/bin' } }, callback);
execFile('git', [], { env: { PATH: '/usr/bin' } }, callback);
cp.spawn('git', [], { 'env': { 'PATH': '/usr/bin' } });
cp.spawn('git', [], { ['env']: { ['PATH']: '/usr/bin' } });
cp.spawn('git', [], { ...options, env: { ...process.env, PATH: '/usr/bin' } });
cp.spawn('git', [], { env: { PATH: dynamicPath, PATH: '/usr/bin' } });

// Dynamic values and later overwrites do not fix the effective PATH.
cp.spawn('git', [], { env: { PATH: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { HOME: '/home/user' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: 42 } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: `/usr/${directory}` } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin', ...process.env } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin' }, ...options }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin', PATH: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin', [key]: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH: '/usr/bin' }, env: dynamicEnv }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { get PATH() { return '/usr/bin'; } } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { PATH() { return '/usr/bin'; } } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { [PATH]: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { [env]: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { PATH: '/usr/bin' }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}

// The override must be in the actual options argument.
cp.exec('git', callback, { env: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.execSync('git', [], { env: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [{ env: { PATH: '/usr/bin' } }]); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], {}, { env: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.execFile('git', callback, { env: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.exec('which git'); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}

const args = ['commit'];
cp.spawn('git', args, { env: { PATH: '/usr/bin' } });
cp.spawnSync('git', args, { env: { PATH: '/usr/bin' } });
cp.execFile('git', args, { env: { PATH: '/usr/bin' } }, callback);
cp.execFileSync('git', args, { env: { PATH: '/usr/bin' } });

function runWithArguments(args) {
    cp.spawn('git', args, { env: { PATH: '/usr/bin' } });
    cp.spawnSync('git', args, { env: { PATH: '/usr/bin' } });
    cp.execFile('git', args, { env: { PATH: '/usr/bin' } }, callback);
    cp.execFileSync('git', args, { env: { PATH: '/usr/bin' } });
}
cp.spawn('git', getArgs(), { env: { PATH: '/usr/bin' } });
cp.spawnSync('git', getArgs(), { env: { PATH: '/usr/bin' } });
cp.execFile('git', getArgs(), { env: { PATH: '/usr/bin' } }, callback);
cp.execFileSync('git', getArgs(), { env: { PATH: '/usr/bin' } });
cp.execFile('git', () => {}, { env: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
const dynamicOptions = { env: { PATH: getPath() } };
cp.spawn('git', dynamicOptions, { env: { PATH: '/usr/bin' } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}

// Single-write aliases, spreads, and computed keys preserve the effective PATH.
const fixedPath = '/usr/bin';
const pathKey = 'PATH';
const envKey = 'env';
const fixedEnv = { [pathKey]: fixedPath };
const fixedOptions = { [envKey]: fixedEnv };
cp.exec('git', fixedOptions);
cp.execSync('git', fixedOptions);
cp.spawn('git', [], fixedOptions);
cp.spawnSync('git', fixedOptions);
cp.execFile('git', [], fixedOptions, callback);
cp.execFileSync('git', fixedOptions);
cp.spawn('git', [], { env: { ...fixedEnv } });
cp.spawn('git', [], { ...fixedOptions });
cp.spawn('git', [], { env: { PATH: dynamicPath, ...fixedEnv } });
cp.spawn('git', [], { env: { PATH: '/usr/bin', ...{ HOME: '/home/user' } } });
cp.spawn('git', [], { env: { PATH: '/usr/bin', ...{} } });

// Unresolved aliases and overrides cannot establish a literal PATH.
let reassignedPath = '/usr/bin';
reassignedPath = getPath();
cp.spawn('git', [], { env: { PATH: reassignedPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
let reassignedEnv = { PATH: '/usr/bin' };
reassignedEnv = getEnvironment();
cp.spawn('git', [], { env: reassignedEnv }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { ...fixedEnv, [key]: dynamicPath } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { ...fixedOptions, env: { PATH: getPath() } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { ...fixedEnv, get PATH() { return '/usr/bin'; } } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
cp.spawn('git', [], { env: { ...fixedEnv, PATH() { return '/usr/bin'; } } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
function withUnknownEnvironment(environment, path) {
    cp.spawn('git', [], { env: { PATH: '/usr/bin', ...environment } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
    cp.spawn('git', [], { env: { PATH: path } }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
}
const recursiveEnvironment = { ...recursiveEnvironment };
cp.spawn('git', [], { env: recursiveEnvironment }); // Noncompliant {{Make sure the "PATH" variable only contains fixed, unwriteable directories.}}
