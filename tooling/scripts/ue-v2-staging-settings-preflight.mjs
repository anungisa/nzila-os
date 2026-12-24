/**
 * Lists the GitHub secrets and variables the Union Eyes staging workflows read, and the ones that are not set. Names only.
 *
 * GitHub never returns the value of a secret, and this script does not ask for the value of a variable. It changes nothing.
 *
 *   node tooling/scripts/ue-v2-staging-settings-preflight.mjs --repo <owner/name>   compare with GitHub (needs `gh`; set GH_BIN to another path)
 *   node tooling/scripts/ue-v2-staging-settings-preflight.mjs                       print the required names only
 * Exit code 1 means that at least one name is missing.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parse } from 'yaml'

/** GitHub provides these itself. */
const BUILT_IN = new Set(['GITHUB_TOKEN'])

/** Every secret and variable a workflow job reads: { kind, name, environment, workflows }. */
export function requiredSettings(workflows) {
  const settings = new Map()
  for (const [file, source] of Object.entries(workflows)) {
    const { jobs = {}, ...rest } = parse(source)
    const scopes = [[null, rest], ...Object.values(jobs).map((job) => [typeof job.environment === 'string' ? job.environment : job.environment?.name ?? null, job])]
    for (const [environment, scope] of scopes) {
      for (const [, kind, name] of JSON.stringify(scope).matchAll(/\b(secrets|vars)\.([A-Za-z0-9_]+)/g)) {
        if (BUILT_IN.has(name)) continue
        const key = `${environment ?? ''}|${kind}|${name}`
        const entry = settings.get(key) ?? { kind: kind === 'secrets' ? 'secret' : 'variable', name, environment, workflows: [] }
        if (!entry.workflows.includes(file)) entry.workflows.push(file)
        settings.set(key, entry)
      }
    }
  }
  return [...settings.values()].sort((a, b) => `${a.environment}${a.kind}${a.name}`.localeCompare(`${b.environment}${b.kind}${b.name}`))
}

/** `present` maps "" (repository) and each environment to { secret: [names], variable: [names] }. A repository name serves every environment. */
export function missingSettings(required, present) {
  return required.filter(({ kind, name, environment }) => !(present['']?.[kind] ?? []).includes(name) && !(environment && (present[environment]?.[kind] ?? []).includes(name)))
}

export function stagingWorkflows(root) {
  const folder = join(root, '.github/workflows')
  return Object.fromEntries(readdirSync(folder).filter((name) => /^ue-v2-staging-.*\.yml$/.test(name)).sort().map((name) => [name, readFileSync(join(folder, name), 'utf8')]))
}

function presentNames(repo, environments) {
  const gh = process.env.GH_BIN ?? 'gh'
  const list = (kind, environment) => JSON.parse(execFileSync(gh, [kind, 'list', '--repo', repo, ...(environment ? ['--env', environment] : []), '--json', 'name'], { encoding: 'utf8', timeout: 60_000 })).map((entry) => entry.name)
  return Object.fromEntries(['', ...environments].map((environment) => [environment, { secret: list('secret', environment), variable: list('variable', environment) }]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const required = requiredSettings(stagingWorkflows(resolve(dirname(fileURLToPath(import.meta.url)), '../..')))
  const at = process.argv.indexOf('--repo')
  const show = (entries) => entries.map((entry) => `  ${entry.kind} ${entry.name} (${entry.environment ? `environment ${entry.environment}` : 'repository'}): ${entry.workflows.join(', ')}`).join('\n')
  if (at < 0) console.log(`${required.length} settings are read:\n${show(required)}`)
  else {
    const missing = missingSettings(required, presentNames(process.argv[at + 1], [...new Set(required.map((entry) => entry.environment).filter(Boolean))]))
    console.log(missing.length ? `${missing.length} of ${required.length} settings are missing:\n${show(missing)}` : `All ${required.length} settings are present. Their values were not checked.`)
    process.exitCode = missing.length ? 1 : 0
  }
}
