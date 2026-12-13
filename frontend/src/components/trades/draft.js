/**
 * The trade being written, kept until the browser tab is closed so that looking at
 * another page doesn't lose it. There is a draft only while the form is open.
 */
const KEY = 'tx-draft'

/** @returns {{ shipId: string, cityId: string, actions: object[] }|null} */
export function readDraft() {
  try {
    const { shipId, cityId, actions } = JSON.parse(sessionStorage.getItem(KEY))
    return Array.isArray(actions) ? { shipId, cityId, actions } : null
  } catch {
    return null
  }
}

export const saveDraft = (draft) => sessionStorage.setItem(KEY, JSON.stringify(draft))
export const clearDraft = () => sessionStorage.removeItem(KEY)
