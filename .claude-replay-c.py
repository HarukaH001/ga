src = open('match-history.js').read()

o1 = '''  function buildRecord(st) {'''
n1 = '''  async function buildRecord(st) {'''
assert o1 in src
src = src.replace(o1, n1)

o2 = '''      durationMs: Date.now() - (st.startedAt || startedAt), session, sides, log: st.history || [] };
  }'''
n2 = '''      durationMs: Date.now() - (st.startedAt || startedAt), session, sides, log: st.history || [] };
    const raw = B().replayLog?.();
    let replay = null;
    if (raw && raw.length) {  // gzipped activation snapshots (user 2026-12-20); halve until it fits the record
      let list = raw;
      for (let i = 0; i < 4; i++) {
        replay = await B().gzipText(JSON.stringify(list), "gzip");
        if (replay.length <= 1500000) break;
        list = list.filter((_, k) => k % 2 === 0);
      }
      if (replay.length > 1500000) replay = null;
    }
    return { ...rec, replay };
  }'''
assert o2 in src
src = src.replace(o2, n2)

o3 = '''    return { mode, training: !!st.training, aiMode: mode === "ai" ? info.aiMode : undefined, ccEnforce: mode === "cc" ? info.ccEnforce : undefined,'''
n3 = '''    const rec = { mode, training: !!st.training, aiMode: mode === "ai" ? info.aiMode : undefined, ccEnforce: mode === "cc" ? info.ccEnforce : undefined,'''
assert o3 in src
src = src.replace(o3, n3)

# the return-object close: "log: st.history || [] };" -> rec close with ";" then the replay block
o4 = '''      durationMs: Date.now() - (st.startedAt || startedAt), session, sides, log: st.history || [] };
    const raw'''
n4 = '''      durationMs: Date.now() - (st.startedAt || startedAt), session, sides, log: st.history || [] };
    const raw'''
assert o4 in src  # after n2 applied the block already reads rec-obj then raw; but n2 inserted "return { ...rec, replay }" AFTER raw block. Order check below.

open('match-history.js', 'w').write(src)
print('part C1 ok')
