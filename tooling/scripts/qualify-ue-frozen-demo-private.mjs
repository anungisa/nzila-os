/** Guarded JavaScript worker. Public entrypoint: python3 -I -S qualify-ue-frozen-demo-private.py. */
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {requirePrivateQualificationEnvironment} from './lib/ue-private-qualification-environment.cjs'

try {
  requirePrivateQualificationEnvironment(process.env)
  process.umask(0o077)
  const [mode, scenario, ...extra] = process.argv.slice(2)
  if (extra.length || !['--list', '--run-owned'].includes(mode) || !/^(?:Demo-0[2-9]|Demo-10)$/.test(scenario ?? '')) throw Error()
  const {tsImport} = await import('tsx/esm/api')
  const recipePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/union-eyes/e2e/helpers/frozen-demo-source-recipes.ts')
  const imported = await tsImport(pathToFileURL(recipePath).href, import.meta.url)
  const run = imported.runFrozenDemoSourceRecipe ?? imported.default?.runFrozenDemoSourceRecipe
  if (typeof run !== 'function') throw Error()
  const receipt = await run(mode, scenario)
  process.stdout.write(JSON.stringify(receipt) + '\n')
} catch {
  process.stderr.write('UE_FROZEN_DEMO_PRIVATE_RECIPE_REFUSED_OR_FAILED\n')
  process.exitCode = 1
}
