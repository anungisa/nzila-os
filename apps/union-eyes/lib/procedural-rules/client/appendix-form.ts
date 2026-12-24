/** The appendix register as the rule form posts it: one row per appendix, one row per dated option or cohort decision. */
const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim()

export function appendixRegisterFromForm(form: FormData) {
  const appendices = form.getAll('appendix.row').map((id) => {
    const p = `appendix.${String(id)}.`
    return {
      appendixRef: text(form, `${p}ref`),
      bargainingGroups: text(form, `${p}groups`).split(/[,\n]/).map((g) => g.trim()).filter(Boolean),
      encoded: form.has(`${p}encoded`),
    }
  })
  const decisions = form.getAll('appendixDecision.row').map((id) => {
    const p = `appendixDecision.${String(id)}.`
    return {
      kind: text(form, `${p}kind`),
      bargainingGroup: text(form, `${p}group`),
      cohort: text(form, `${p}cohort`) || null,
      appendixRef: text(form, `${p}ref`),
      effectiveFrom: text(form, `${p}from`),
      sourceReference: text(form, `${p}source`),
    }
  })
  return {
    ...(appendices.length
      ? {
          appendixRefs: appendices.filter((a) => a.encoded).map((a) => a.appendixRef),
          appendixGroups: appendices.map(({ appendixRef, bargainingGroups }) => ({ appendixRef, bargainingGroups })),
        }
      : {}),
    ...(decisions.length ? { appendixDecisions: decisions } : {}),
  }
}
