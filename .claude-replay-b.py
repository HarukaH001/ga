src = open('game.js').read()

# 2. phase-end + final snapshots
o1 = '''      state.status="finished";
      state.winner=E.winnerByVp(state);'''
n1 = '''      state.winner=E.winnerByVp(state);
      replayBuf.push({n:(state.history||[]).length,body:packGame(),final:true});
      state.status="finished";'''
assert o1 in src
src = src.replace(o1, n1)

o2 = '''    state.phase=2;
    state.currentTick=11;
    state.round=1;'''
n2 = '''    state.phase=2;
    state.currentTick=11;
    state.round=1;
    replayPush(packGame());  // the scored Phase-1 end state, for the replay'''
assert o2 in src
src = src.replace(o2, n2)

# 3. clear on new game (same reset that clears claudeMatch)
o3 = '''    trainingNext=false;undoStack=[];pins=[];'''
n3 = '''    trainingNext=false;undoStack=[];pins=[];replayBuf.length=0;replayMode=false;'''
assert o3 in src
src = src.replace(o3, n3)

# 4. expose to match-history via the bridge
o4 = '''globalThis.GA_BRIDGE={volume:()=>'''
n4 = '''globalThis.GA_BRIDGE={replayLog:()=>replayBuf,gzipText:(t,w)=>gzipText(t,w),replayOpen:text=>replayOpen(text),volume:()=>'''
assert o4 in src
src = src.replace(o4, n4)
open('game.js', 'w').write(src)
print('part B ok')
