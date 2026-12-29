/** Private in-process brand for evidence-adapter admissions. Plain objects and
 * copied/spread receipts are not capabilities and cannot enter kernel retention.
 */
const issued = new WeakSet()
export function issuePassiveAgreementAdmission(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('invalid passive admission')
  const receipt = Object.freeze({ ...value })
  issued.add(receipt)
  return receipt
}
export function isPassiveAgreementAdmission(value) {
  return !!value && typeof value === 'object' && issued.has(value)
}
