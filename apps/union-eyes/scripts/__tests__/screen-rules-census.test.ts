/**
 * The screen rules (UEQ-UX-01, UEQ-UX-03): what a served screen shows has a name, can be reached from the keyboard and is in the reader's language.
 *
 * The first part pins what each rule finds and what it leaves alone. The second runs the census over the real tree: no served screen breaks a rule outside the sites accepted by
 * name, and an accepted site that is no longer there fails, so an exception cannot outlive its reason.
 */
import { describe, expect, it } from 'vitest'
import { findScreenProblems } from '../lib/frontend-census/screen-rules'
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

  it('finds English words written on the screen, and accepts the English side of a choice', () => {
    expect(kinds('const a = <p>Save your changes</p>')).toEqual(['ENGLISH_LITERAL'])
    expect(kinds('const a = <input aria-label={t("x")} placeholder="Search members" />')).toEqual(['ENGLISH_LITERAL'])
    expect(kinds(`const a = <p>{fr ? 'Enregistrer' : 'Save your changes'}</p>; const copy = { en: { title: 'Save your changes' }, fr: { title: 'Enregistrer' } }`)).toEqual([])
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
