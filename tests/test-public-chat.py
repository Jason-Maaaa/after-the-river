import json
import sqlite3
import subprocess
from pathlib import Path

root=Path(__file__).resolve().parents[1]
sql=json.loads(subprocess.check_output(['node','--input-type=module','-e',
 "import * as queries from './lib/player-tools.js'; console.log(JSON.stringify(queries))"],cwd=root))
db=sqlite3.connect(':memory:')
for migration in sorted((root/'drizzle').glob('*.sql')):
    db.executescript(migration.read_text())
for user in ['a','b','c']:
    db.execute('INSERT INTO poker_profiles(user_id,nickname,created_at,updated_at) VALUES(?,?,1,1)',(user,'同名'))

def send(user,key,ts,body='公共消息'):
    db.execute(sql['CHAT_INSERT'],(user,key,body,ts))
    db.execute(sql['CHAT_TRIM'])

def messages(user):
    return db.execute(sql['CHAT_LIST'],(user,)).fetchall()

def revision():
    return db.execute(sql['CHAT_REVISION']).fetchone()[0]

send('guest','bad',1)
assert not messages('c')
send('a','one',1000)
send('a','two',1001)
send('a','one',4000)
send('b','one',3000)
assert len(messages('a'))==2
assert [m[-1] for m in messages('a')]==[1,0]
assert [m[-1] for m in messages('c')]==[0,0]
item=messages('a')[0][0]
before=revision()
assert not db.execute(sql['CHAT_WITHDRAW'],(item,'b')).fetchone()
assert db.execute(sql['CHAT_WITHDRAW'],(item,'a')).fetchone()==(item,)
assert revision()!=before
send('a','one',8000)
assert messages('c')[0][2]=='' and len(messages('c'))==2
for n in range(130):
    send('b',str(n),10000+2000*n,str(n))
assert [m[2] for m in messages('c')]==[str(i) for i in range(30,130)]
assert not db.execute('SELECT * FROM poker_rooms').fetchall()
print('Public feed: authenticated profile, one channel, cooldown, idempotency, own withdrawal, revision and last 100 passed.')
