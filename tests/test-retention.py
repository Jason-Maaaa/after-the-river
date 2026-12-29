import sqlite3,json,subprocess
from pathlib import Path
q=json.loads(subprocess.check_output(['node','--input-type=module','-e',"import {RETAINED_SQL,OWNED_ACTIVE_SQL,INSERT_ROOM_SQL,UPDATE_ROOM_SQL,OFFLINE_GUARD,VISIBLE_ROOMS_SQL} from './lib/room-retention.js';console.log(JSON.stringify({RETAINED_SQL,OWNED_ACTIVE_SQL,INSERT_ROOM_SQL,UPDATE_ROOM_SQL,OFFLINE_GUARD,VISIBLE_ROOMS_SQL}));"],cwd=Path(__file__).resolve().parents[1]));db=sqlite3.connect(':memory:');db.execute('CREATE TABLE poker_rooms(code TEXT PRIMARY KEY,owner TEXT,payload TEXT,version INT,updated_at INT)')
db.execute('CREATE TABLE poker_presence(code TEXT,user_id TEXT,guest_token TEXT)')
def put(code,owner,state,time):db.execute(q['INSERT_ROOM_SQL'],(code,owner,json.dumps({'state':{'status':state}}),time,owner))
for i in range(8):put(str(i),'a','playing' if i<3 else 'complete',i)
assert [r[0] for r in db.execute(q['RETAINED_SQL'],('a',))]==['2','1','0','7','6']
assert db.execute('select count(*) from poker_rooms').fetchone()[0]==8 # archives not deleted
put('guest','b','playing',100)
# Archived old row cannot be revived with a stale pre-read/CAS.
assert db.execute(q['UPDATE_ROOM_SQL'],(json.dumps({'state':{'status':'playing'}}),101,'3',0,'a')).fetchone() is None
# Two retained rows can start; the next create is rejected atomically at five playing.
for code in ['7','6']:assert db.execute(q['UPDATE_ROOM_SQL'],(json.dumps({'state':{'status':'playing'}}),102,code,0,'a')).fetchone()
put('blocked','a','idle',103);assert db.execute('select code from poker_rooms where code="blocked"').fetchone() is None
# Duplicate / stale CAS does not mutate a second time.
assert db.execute(q['UPDATE_ROOM_SQL'],(json.dumps({'state':{'status':'complete'}}),104,'7',0,'a')).fetchone() is None
assert db.execute('select payload from poker_rooms where code="guest"').fetchone()[0]==json.dumps({'state':{'status':'playing'}})
# Tie break stable, rapid creates retain only latest five plus protected rooms.
db.execute(q['UPDATE_ROOM_SQL'],(json.dumps({'state':{'status':'complete'}}),104,'7',1,'a'))
for i in range(50):put('new%02d'%i,'a','idle',200+i)
assert len(list(db.execute(q['RETAINED_SQL'],('a',))))==5
print('SQLite retention: deterministic five, protected playing cap, archive no deletion, atomic insert/update guards, stale CAS and owner isolation passed')

rows=db.execute(q['VISIBLE_ROOMS_SQL'],('a','a')).fetchall()
assert len([r for r in rows if r[-1]==0])==5
assert all(r[1]=='a' for r in rows)
db.execute("INSERT INTO poker_presence VALUES ('guest','watch','token')")
assert [r[0] for r in db.execute(q['VISIBLE_ROOMS_SQL'],('watch','watch'))]==['guest']
# Joined rooms remain visible without exposing another owner's unrelated rooms.
db.execute("UPDATE poker_rooms SET payload=json_set(payload,'$.seats',json(?)) WHERE code='guest'",(json.dumps([{'kind':'human','user':'a'}]),))
assert any(r[0]=='guest' for r in db.execute(q['VISIBLE_ROOMS_SQL'],('a','a')))
# Legacy overflow of playing rooms is protected, never silently archived.
for i in range(7):db.execute('INSERT INTO poker_rooms VALUES (?,?,?,0,?)',('legacy'+str(i),'c',json.dumps({'state':{'status':'playing'}}),i))
assert len([r for r in db.execute(q['VISIBLE_ROOMS_SQL'],('c','c')) if r[-1]==0])==7
put('no-new','c','idle',999);assert db.execute("SELECT code FROM poker_rooms WHERE code='no-new'").fetchone() is None
print('Metadata-only listing, joined-room visibility, owner privacy and protected legacy overflow passed')

# An owner closure is permanent, protects history, and frees a playing slot.
for i in range(5):put('end'+str(i),'d','playing',i)
closed=json.dumps({'state':{'status':'cancelled','handNo':1},'closedAt':101,'seats':[{'kind':'human','user':'guest'}]})
assert db.execute(q['UPDATE_ROOM_SQL'],(closed,101,'end2',0,'d')).fetchone()==(1,)
assert db.execute(q['UPDATE_ROOM_SQL'],(closed,102,'end2',1,'d')).fetchone() is None
assert 'end2' not in [r[0] for r in db.execute(q['RETAINED_SQL'],('d',))]
put('fresh','d','idle',103)
assert {r[0] for r in db.execute(q['OWNED_ACTIVE_SQL'],('d','d'))}=={'end0','end1','end3','end4','fresh'}
for user in ('d','guest'):
 rows=db.execute(q['VISIBLE_ROOMS_SQL'],(user,user)).fetchall()
 assert [r[-2:] for r in rows if r[0]=='end2']==[(1,1)]
assert db.execute('SELECT payload FROM poker_rooms WHERE code="end2"').fetchone()[0]==closed
db.execute("INSERT INTO poker_presence VALUES ('end2','watch','token')")
assert [r[0] for r in db.execute(q['VISIBLE_ROOMS_SQL'],('watch','watch'))]==['guest']
print('Closed rooms release active slots, remain archived for all participants, and cannot be revived.')

# A heartbeat can race the room write without changing its version.
db.execute('ALTER TABLE poker_presence ADD COLUMN seen_at INTEGER DEFAULT 0')
db.execute("INSERT INTO poker_presence(code,user_id,seen_at) VALUES ('end1','d',1001),('end0','d',9999)")
guarded=q['UPDATE_ROOM_SQL'].replace(' RETURNING version',q['OFFLINE_GUARD']+' RETURNING version')
params=(json.dumps({'state':{'status':'playing'},'covering':True}),104,'end1',0,'d',json.dumps(['d']))
assert db.execute(guarded,(*params,1000)).fetchone() is None
assert db.execute(guarded,(*params,1001)).fetchone()==(1,)
print('Heartbeat racing a stale disconnect blocks the takeover atomically.')
