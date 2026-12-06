// Native spawn gives us the verified npm entry on descriptor 3. Give it its installed
// URL for normal package imports while supplying its main module from the pinned bytes.
import {register} from 'node:module';
import {pathToFileURL} from 'node:url';

const entry = pathToFileURL(process.argv[1]).href;
const hook = `
  import {readFileSync} from 'node:fs';
  let entry;
  export function initialize(url) { entry = url; }
  export function resolve(specifier, context, next) {
    return specifier === 'aphrodite:installed-cli'
      ? {url: entry, shortCircuit: true} : next(specifier, context);
  }
  export function load(url, context, next) {
    return url === entry
      ? {format: 'module', source: readFileSync(3), shortCircuit: true} : next(url, context);
  }
`;
register('data:text/javascript,' + encodeURIComponent(hook), {data: entry});
process.execArgv.length = 0;
await import('aphrodite:installed-cli');
