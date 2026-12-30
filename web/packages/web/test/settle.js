// On a busy computer the browser's storage and its locks answer later than any fixed wait. This goes before wink.js: it
// counts what the browser answers, and gives the checks a wait that goes at its pace.
{
  // What it has still to answer.
  const asked = new Set();
  let answered = 0;
  const noteAnswer = wanted => {
    if (asked.delete(wanted)) answered++;
  };
  // The locks that someone has: whoever waits for one of these does not wait for the browser.
  const held = new Set();

  const { transaction } = IDBDatabase.prototype;
  IDBDatabase.prototype.transaction = function (...args) {
    const opened = transaction.apply(this, args);
    asked.add(opened);
    for (const end of ["complete", "abort"]) opened.addEventListener(end, () => noteAnswer(opened));
    return opened;
  };

  const { request } = LockManager.prototype;
  LockManager.prototype.request = function (name, ...rest) {
    const run = rest.pop();
    const wanted = { name };
    asked.add(wanted);
    return request.call(this, name, ...rest, async lock => {
      noteAnswer(wanted);
      if (!lock) return run(lock);
      held.add(name);
      try {
        return await run(lock);
      } finally {
        held.delete(name);
      }
    });
  };

  // Wink goes over everything it keeps after each receipt, which no check waits for: what a press sets going has long
  // ended by this many answers.
  const ENOUGH = 40;
  const later = setTimeout;
  const pass = ms => new Promise(resolve => later(resolve, ms));
  const isAnswering = () => [...asked].some(({ name }) => !held.has(name));
  window.settle = async ms => {
    await pass(ms);
    const last = answered + ENOUGH;
    while (isAnswering() && answered < last) await pass(5);
  };
}
