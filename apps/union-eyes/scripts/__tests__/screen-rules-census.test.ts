/**
 * The screen rules (UEQ-UX-01, UEQ-UX-03): what a served screen shows has a name, can be reached from the keyboard and is in the reader's language.
 *
 * The first part pins what each rule finds and what it leaves alone. The second runs the census over the real tree: no served screen breaks a rule outside the sites accepted by
 * name, and an accepted site that is no longer there fails, so an exception cannot outlive its reason.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { findScreenProblems } from '../lib/frontend-census/screen-rules'
import { contrast, readPalette } from '../lib/frontend-census/text-contrast'
import { ACCEPTED, countByKind, KINDS, runCensus } from '../runtime/screen-rules-census'

const kinds = (source: string) => findScreenProblems('components/x.tsx', source).map((problem) => problem.kind)

describe('controls have a name', () => {
  it('finds a button that shows only an icon, and accepts a label, a title, words or a hidden text', () => {
    expect(kinds('const a = <button onClick={f}><X /></button>')).toEqual(['UNNAMED_BUTTON'])
    expect(kinds('const a = <Button size="icon"><Trash className="h-4" /></Button>')).toEqual(['UNNAMED_BUTTON'])
    expect(kinds(`const a = <><button aria-label={t('close')}><X /></button><button>{t('close')}</button><button><X /><span className="sr-only">{t('close')}</span></button></>`)).toEqual([])
  })

  it('finds a field without a label, and accepts one inside a label, named by one, or labelled in the file', () => {
    expect(kinds('const a = <input value={v} onChange={f} />')).toEqual(['UNNAMED_INPUT'])
    expect(kinds(`const a = <><label>{t('name')}<input value={v} /></label><label htmlFor="n">{t('name')}</label><input id="n" /><Input aria-label={t('name')} /></>`)).toEqual([])
  })
})

describe('the keyboard reaches it', () => {
  it('finds a file input taken out of the page when nothing else opens it', () => {
    expect(kinds(`const a = <label>{t('add')}<input type="file" className="hidden" /></label>`)).toEqual(['HIDDEN_FILE_INPUT'])
    expect(kinds(`const a = <label>{t('add')}<input type="file" className="sr-only" /></label>`)).toEqual([])
  })

  it('finds an element that acts only on a click', () => {
    expect(kinds(`const a = <div onClick={open}>{t('open')}</div>`)).toEqual(['CLICK_ONLY'])
    expect(kinds(`const a = <button onClick={open}>{t('open')}</button>`)).toEqual([])
  })

  it('finds a badge that filters on a click, and accepts a toggle button that looks like one', () => {
    expect(kinds('const a = <Badge onClick={() => toggle(tag)}>{words(tag)}</Badge>')).toEqual(['CLICK_ONLY'])
    expect(kinds('const a = <button type="button" aria-pressed={on} className={badgeVariants()} onClick={() => toggle(tag)}>{words(tag)}</button>')).toEqual([])
  })
})

describe('the words are in the language of the reader', () => {
  it('finds the words of a server or an exception shown as they came', () => {
    expect(kinds('async function f() { setError(await readApiError(res, fallback)) }')).toEqual(['RAW_FAILURE_TEXT'])
    expect(kinds('try { a() } catch (error) { setError(error.message) }')).toEqual(['RAW_FAILURE_TEXT'])
    expect(kinds('try { a() } catch (error) { setError(userFailureText(error, fallback, failureLanguage(locale))) }')).toEqual([])
  })

  it('finds a stored code dressed up as English, and a language compared with one spelling of French', () => {
    expect(kinds(`const a = <span>{row.status.replace(/_/g, ' ')}</span>`)).toEqual(['RAW_CODE'])
    expect(kinds(`const fr = locale === 'fr'`)).toEqual(['EXACT_LOCALE'])
    expect(kinds(`const fr = locale.startsWith('fr')`)).toEqual([])
  })

  it('finds a stored code drawn as it is stored, and accepts it looked up, or drawn because the table does not know it', () => {
    expect(kinds('const a = <Badge>{item.status}</Badge>')).toEqual(['RAW_CODE'])
    expect(kinds('const a = <p>{`${t("state")}: ${event.eventType}`}</p>')).toEqual(['RAW_CODE'])
    expect(kinds('const a = <p>{open ? item.priority : t("none")} {row.reasonCode ?? "-"} {row.role.toUpperCase()}</p>')).toEqual(['RAW_CODE', 'RAW_CODE', 'RAW_CODE'])
    expect(kinds(`const a = <p>{code('status', item.status)} {copy.status} {labels[item.status] ?? item.status}</p>`)).toEqual([])
    expect(kinds('const a = <p>{WORDS[item.status] ? t(WORDS[item.status]) : item.status} {t.has(item.role) ? t(item.role) : item.role}</p>')).toEqual([])
    // A condition that only compares the code has looked nothing up.
    expect(kinds(`const a = <p>{item.status === 'open' ? t('open') : item.status}</p>`)).toEqual(['RAW_CODE'])
  })

  it('finds a choice named by the value it sends, and accepts one named by words', () => {
    expect(kinds('const a = types.map((type) => <option key={type} value={type}>{type}</option>)')).toEqual(['RAW_CODE'])
    expect(kinds('const a = types.map((type) => <SelectItem value={type}>{type}</SelectItem>)')).toEqual(['RAW_CODE'])
    expect(kinds('const a = types.map((type) => <TabsTrigger value={type}>{type}</TabsTrigger>)')).toEqual(['RAW_CODE'])
    expect(kinds(`const a = types.map((type) => <option value={type}>{code('type', type)}</option>)`)).toEqual([])
    expect(kinds('const a = people.map((person) => <option value={person.id}>{person.name}</option>)')).toEqual([])
  })

  it('finds English words written on the screen, and accepts the English side of a choice', () => {
    expect(kinds('const a = <p>Save your changes</p>')).toEqual(['ENGLISH_LITERAL'])
    expect(kinds('const a = <input aria-label={t("x")} placeholder="Search members" />')).toEqual(['ENGLISH_LITERAL'])
    expect(kinds(`const a = <p>{fr ? 'Enregistrer' : 'Save your changes'}</p>; const copy = { en: { title: 'Save your changes' }, fr: { title: 'Enregistrer' } }`)).toEqual([])
  })

  it('finds white text on a shade too light for it, and leaves tints, other states and dark shades alone', () => {
    expect(kinds('const a = <span className="bg-green-600 px-2 text-white" />')).toEqual(['LOW_CONTRAST'])
    expect(kinds(`const c = high ? 'bg-orange-600 text-white' : 'bg-orange-50 text-orange-700'`)).toEqual(['LOW_CONTRAST'])
    expect(kinds('const a = <Badge variant="default" className="bg-green-600">{t("x")}</Badge>')).toEqual(['LOW_CONTRAST'])
    expect(kinds('const a = <Badge variant="outline" className="bg-green-500/10 text-green-700">{t("x")}</Badge>')).toEqual([])
    expect(kinds('const a = <Badge className="bg-green-100 text-green-800 text-xs">{t("x")}</Badge>')).toEqual([])
    expect(kinds('const a = <span className="bg-green-700 text-white hover:bg-green-600 dark:bg-green-500" />')).toEqual([])
    expect(kinds('const a = <span className="bg-green-500 text-green-950" />')).toEqual([])
  })

  it('finds text in a shade that does not read on what is behind it, and leaves icons, dark panels and backgrounds it cannot know alone', () => {
    const palette = readPalette(readFileSync(createRequire(import.meta.url).resolve('tailwindcss/theme.css'), 'utf8'))
    expect(contrast(palette.get('gray-400')!, 1)).toBeCloseTo(2.6, 1)
    expect(contrast(palette.get('green-600')!, 1)).toBeCloseTo(3.21, 1)
    const low = (text: string) => findScreenProblems('components/a/example.tsx', text, palette).filter((problem) => problem.kind === 'LOW_CONTRAST').map((problem) => problem.text)
    expect(low('const a = <div className="bg-white"><p className="text-xs text-gray-400">{t("x")}</p></div>')).toEqual(['text-gray-400 on white is 2.60:1, text-gray-500 reads'])
    expect(low('const a = <p className="bg-green-50 text-green-600">{t("x")}</p>')).toEqual([expect.stringContaining('text-green-700 reads')])
    // Large text needs 3:1; the same shade reads there.
    expect(low('const a = <div className="bg-white"><p className="text-2xl text-green-600">{t("x")}</p></div>')).toEqual([])
    expect(low('const a = <div className="bg-slate-900"><p className="text-slate-300">{t("x")}</p></div>')).toEqual([])
    expect(low('const a = <div className="bg-white"><Clock className="h-4 w-4 text-gray-400" /></div>')).toEqual([])
    expect(low('const a = <div style={{ backgroundImage: url }}><p className="text-stone-200">{t("x")}</p></div>')).toEqual([])
    expect(low(`const a = <div className={open ? 'bg-slate-900' : 'bg-white'}><p className="text-gray-300">{t("x")}</p></div>`)).toEqual([])
  })

  it('finds a control drawn inside another', () => {
    expect(kinds('const a = <Link href="/a"><Button>{t("x")}</Button></Link>')).toEqual(['NESTED_CONTROL'])
    expect(kinds('const a = <TabsTrigger value="a"><Link href="/a">{t("x")}</Link></TabsTrigger>')).toEqual(['NESTED_CONTROL'])
    expect(kinds('const a = <Button asChild><Link href="/a">{t("x")}</Link></Button>')).toEqual([])
    expect(kinds('const a = <Button icon={<Link href="/a">{t("x")}</Link>}>{t("y")}</Button>')).toEqual([])
  })

  it('finds a block inside a paragraph, which the browser moves out of it', () => {
    expect(kinds('const a = <p>{t("x")}<div>{t("y")}</div></p>')).toEqual(['BLOCK_IN_PARAGRAPH'])
    expect(kinds('const a = <CardDescription>{busy ? <Skeleton /> : t("x")}</CardDescription>')).toEqual(['BLOCK_IN_PARAGRAPH'])
    expect(kinds('const a = <p>{t("x")} <Badge variant="outline">{t("y")}</Badge></p>')).toEqual([])
    expect(kinds('const a = <CardDescription asChild><div>{t("x")}</div></CardDescription>')).toEqual([])
    expect(kinds('const a = <div><p>{t("x")}</p><ul>{rows}</ul></div>')).toEqual([])
  })

  it('finds a box that scrolls and takes no focus', () => {
    expect(kinds('const a = <div className="max-h-40 overflow-y-auto">{rows}</div>')).toEqual(['SCROLL_NO_FOCUS'])
    expect(kinds('const a = <ScrollRegion className="max-h-40 overflow-y-auto">{rows}</ScrollRegion>')).toEqual([])
    expect(kinds('const a = <pre tabIndex={0} className="overflow-auto">{text}</pre>')).toEqual([])
  })
})

describe('the served screens', () => {
  const report = runCensus()

  it('reads the screens a person can open', () => {
    expect(report.files).toBeGreaterThan(400)
  })

  it.each(KINDS)('has no %s outside the accepted sites', (kind) => {
    expect(report.findings.filter((finding) => finding.kind === kind).map((finding) => `${finding.file}:${finding.line} ${finding.text}`)).toEqual([])
    expect(countByKind(report.findings)[kind]).toBe(0)
  })

  it('accepts a site only with a reason, and only while it is there', () => {
    expect(ACCEPTED.filter((entry) => entry.reason.length < 20)).toEqual([])
    expect(report.stale).toEqual([])
  })
})
