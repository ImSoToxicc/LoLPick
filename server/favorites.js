// The player's favourite champions, one list per role plus their usual bans. Kept on the PC rather
// than in the phone's browser: same lists on every phone, whatever address the page was opened with.
import fs from 'node:fs';

const LISTS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY', 'ANY', 'BAN']; // ANY: modes without roles
const MAX = 200; // per list

export class Favorites {
  // file: null to keep them in memory only (demo).
  constructor(file) {
    this.file = file;
    this.lists = Object.fromEntries(LISTS.map((l) => [l, []]));
    if (!file) return;
    try {
      this._apply(JSON.parse(fs.readFileSync(file, 'utf8')), true);
    } catch {
      /* none yet */
    }
  }

  _apply(lists, add) {
    for (const name of LISTS) {
      const ids = lists?.[name];
      if (!Array.isArray(ids)) continue;
      const valid = ids.filter((id) => Number.isInteger(id) && id > 0);
      this.lists[name] = add ? [...new Set([...this.lists[name], ...valid])].slice(0, MAX) : this.lists[name].filter((id) => !valid.includes(id));
    }
  }

  // { add: { MIDDLE: [103] }, remove: { BAN: [35] } }
  change(request) {
    this.lists = { ...this.lists };
    this._apply(request?.add, true);
    this._apply(request?.remove, false);
    if (this.file) fs.writeFileSync(this.file, JSON.stringify(this.lists));
    return this.lists;
  }
}
