"""Essais de l'interface avec un module Android simulé.  python3 tests/test_alarmes.py [dossier de captures]"""
import re, datetime as D, http.server, json, os, sys, tempfile, threading, functools, glob
from playwright.sync_api import sync_playwright
import openpyxl
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
OUT = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Q, directory=ROOT))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_port}/'
MOCK = '''
window.__N={plan:null,log:[],fired:{},since:Date.now()-5*86400000,files:[],lu:[],listeners:{},build:99};
const H={AlarmNative:{
 setPlan:async o=>{__N.plan=o;return{scheduled:o.occ.length,failed:0}},
 diag:async()=>({log:JSON.stringify(__N.log),fired:JSON.stringify(__N.fired),since:__N.since,stored:__N.plan?__N.plan.occ.length:0,nextAt:0,nextOurs:true,state:'',bgRestricted:false}),
 addLog:async o=>{__N.log.push({t:Date.now(),m:o.msg})},
 status:async()=>({sdk:33,exact:true,fullScreen:true,notifications:true,batteryFree:true,overlay:true,bgFree:true}),
 keepAlive:async()=>({on:true}),appInfo:async()=>({versionCode:__N.build}),getLaunchAlarm:async()=>({alarmId:null}),addListener:async()=>({remove(){}}),
 findEvents:async()=>({allowed:false,events:[]}),saveToDownloads:async o=>{__N.files.push(o);return{uri:'content://x',name:o.name}},
 downloadAndInstall:async o=>{__N.apk=o}},
 App:{addListener:(n,f)=>{__N.listeners[n]=f;return Promise.resolve({remove(){}})},minimizeApp:async()=>{__N.min=1}},
 LiveUpdate:{ready:async()=>{__N.lu.push('ready')},downloadBundle:async o=>{__N.lu.push('dl '+o.bundleId)},setNextBundle:async o=>{__N.lu.push('next '+o.bundleId)},reload:async()=>{__N.lu.push('reload')}}};
window.Capacitor={isNativePlatform:()=>true,registerPlugin:n=>new Proxy({},{get:(t,k)=>k==='then'?undefined:((H[n]||{})[k]||(async()=>({})))})};
'''
ok = ko = 0
def check(name, cond, info=''):
    global ok, ko
    if cond: ok += 1
    else: ko += 1
    print(('  ok   ' if cond else '  RATÉ ') + name + ('' if cond else f'  → {info}'))
class Phone:
    def __init__(s, now='2026-12-22T10:00:00+01:00', dark=False, version=None, w=360, h=780, **k):
        s.c = B.new_context(viewport={'width': w, 'height': h}, timezone_id='Europe/Madrid', locale='fr-FR', has_touch=True, is_mobile=True, device_scale_factor=2, color_scheme='dark' if dark else 'light', **k)
        s.p = s.c.new_page(); s.err = []; s.dlg = []; s.ans = True
        s.p.on('pageerror', lambda e: s.err.append(str(e)))
        s.p.on('dialog', lambda d: (s.dlg.append(d.message), d.accept() if s.ans else d.dismiss()))
        s.p.route('**/lib/capacitor.js', lambda r: r.fulfill(body=MOCK, content_type='text/javascript'))
        s.ver = version
        def ext(r):
            if 'version.json' in r.request.url and s.ver: r.fulfill(json=s.ver, headers={'access-control-allow-origin': '*'})
            elif 'releases/latest' in r.request.url and s.ver: r.fulfill(json={'tag_name': 'v3.0.0-b120', 'assets': [{'name': 'A.apk', 'browser_download_url': 'https://x/A.apk'}]}, headers={'access-control-allow-origin': '*'})
            else: r.abort()
        s.p.route(re.compile('^https:'), ext)
        s.at(now); s.p.goto(URL); s.p.wait_for_timeout(350)
    def at(s, now): s.p.clock.set_fixed_time(D.datetime.fromisoformat(now))
    def ev(s, x, a=None): return s.p.evaluate(x, a)
    def reload(s): s.p.reload(); s.p.wait_for_timeout(400)
    def wait(s, ms=300): s.p.wait_for_timeout(ms)
    def al(s): return s.ev("S.alarms.map(a=>[a.time,(a.schedule.dates||[]).join(','),a.title])")
    def add(s, js): s.ev("async o=>{const a=blankAlarm();const{schedule,...r}=o;Object.assign(a,r);a.createdAt=a.updatedAt=Date.now()-9e8;if(schedule)a.schedule=Object.assign(newSchedule(schedule.type),schedule);S.alarms.push(a);await saveAlarms();go('list')}", js); s.wait(80)
    def file(s, f):
        if s.ev('S.tab') != 'import' or s.ev('!!S.imp'): s.ev("S.imp=null;go('import')")
        s.p.set_input_files('#impFile', f); s.p.wait_for_function('!!S.imp'); s.wait(350)
    def imp(s, f):
        s.file(f); r = s.diff(); s.ev('applyImport()'); s.wait(250); return r
    def diff(s): return s.ev("(()=>{const{list,skipped}=buildCandidates();const d=diffImport(list);return{add:d.add.length,upd:d.upd.length,same:d.same.length,del:d.del.length,mine:d.mine,bad:skipped.bad,src:S.imp.sourceName,rows:list.map(c=>c.date)}})()")
T = tempfile.mkdtemp()
def xl(name, rows):
    w = openpyxl.Workbook(); s = w.active; s.title = 'Séances'; s.append(['Date', 'Classe', 'Créneau', 'Salle', 'Séance', 'Éval.', 'Contenu'])
    for r in rows: s.append(r)
    p = os.path.join(T, name + '.xlsx'); w.save(p); return p
R = [['05/01', '6A', '8h30', '216', 'H4 - Rome', '★', 'Rome'], ['05/01', '5B', '10h30', '216', 'H3 - Islam', '★', 'Islam'], ['07/01', '6B', '9h30', '210', 'H4 - Rome', '★', 'Rome'], ['12/01', '5A', '14h', '210', 'G2 - Eau', 'INT', 'Eau']]
SEED = [dict(title='Se lever', time='06:45', level='normal', schedule=dict(type='weekly', weekdays=[1, 2, 3, 4, 5], start='2026-12-01')),
        dict(title='Rendre les copies de 5B', time='17:30', level='urgent', description='Copies H3 et barème, casier de la vie scolaire.', contact=dict(name='Vie scolaire', phone='+34 976 00 00 00', email=''), place=dict(label='Salle 216', url=''), schedule=dict(type='dates', dates=['2026-12-22'])),
        dict(title='Sortir la poubelle jaune', time='21:00', level='info', mode='notif', schedule=dict(type='weekly', weekdays=[2, 5], start='2026-12-01')),
        dict(title='Demain : évaluation Rome, 6A', time='20:00', level='important', schedule=dict(type='dates', dates=['2027-01-04'])),
        dict(title='Payer le loyer', time='09:00', level='normal', enabled=False, schedule=dict(type='monthly', monthDays=[1], start='2026-12-01'))]

def t_roulette():
    f = xl('Séances', R)
    for d in (0, 100, 250, 450):
        p = Phone(); p.file(f)
        p.ev("d=>new Promise(r=>{const c=document.querySelector('.wheel[data-for=impVeille] .wcol');[...c.querySelectorAll('.witem')].find(x=>x.dataset.i=='69').click();setTimeout(()=>{document.querySelector('[data-f=star]').click();setTimeout(r,700)},d)})", d)
        check(f'import, filtre {d} ms après la roulette', p.ev('S.imp.veilleTime') == '21:00', p.ev('S.imp.veilleTime')); p.c.close()
        p = Phone(); p.add(dict(title='X', time='06:45', schedule=dict(type='dates', dates=['2027-01-05'])))
        p.ev("openEditor(S.alarms[0].id)"); p.wait(400)
        p.ev("d=>new Promise(r=>{const c=document.querySelector('.wheel[data-for=edTime] .wcol');[...c.querySelectorAll('.witem')].find(x=>x.dataset.i=='56').click();setTimeout(()=>{document.querySelector('[data-ed=save]').click();setTimeout(r,500)},d)})", d)
        check(f'alarme, enregistrée {d} ms après la roulette', p.al()[0][0] == '08:45', p.al()); p.c.close()
    p = Phone(); p.file(f)
    for x in ('[data-f=star]', '[data-f=marked]', '[data-f=star]'): p.ev("x=>document.querySelector(x).click()", x); p.wait(40)
    p.wait(500); check('appuis très rapides', p.ev('S.imp.veilleTime') == '20:00', p.ev('S.imp.veilleTime'))
def t_passee():
    p = Phone(); p.p.click('#fab'); p.p.fill('#edTitle', 'Test'); p.p.click('[data-ed=save]'); p.wait()
    check('nouvelle alarme à 10 h, heure 07:30 : demain', p.al() == [['07:30', '2026-12-23', 'Test']], p.al())
    p.p.click('#fab'); p.wait(300); p.ev("wheelSet('edTime','18:00');document.getElementById('edTime').value='18:00';document.getElementById('edTime').dispatchEvent(new Event('input',{bubbles:true}))"); p.wait(600); p.p.click('[data-ed=save]'); p.wait()
    check('heure changée pour 18:00 : aujourd’hui', p.al()[1][:2] == ['18:00', '2026-12-22'], p.al())
    p.ev("openEditor(null,'2026-12-01')"); p.ans = False; p.p.click('[data-ed=save]'); p.wait()
    check('date passée refusée si on ne veut pas la déplacer', len(p.al()) == 2 and p.dlg, p.al())
def t_import():
    f = xl('Séances', R); p = Phone(); p.imp(f)
    check('4 rappels la veille à 20:00', [x[:2] for x in p.al()] == [['20:00', d] for d in ('2027-01-04', '2027-01-04', '2027-01-06', '2027-01-11')], p.al())
    r = p.imp(f); check('même fichier : rien ne change', (r['add'], r['upd'], r['del']) == (0, 0, 0), r)
    r = p.imp(xl('Séances (1)', R)); check('« Séances (1) » : pas de doublon', (r['add'], r['src']) == (0, 'Séances'), r)
    p.file(xl('Calendrier janvier', R)); check('fichier renommé : proposition', p.p.locator('[data-twin]').count() == 1)
    p.p.click('[data-twin]'); p.wait(); r = p.diff(); check('… acceptée : pas de doublon', r['add'] == 0 and r['same'] == 4, r)
    m = [x[:] for x in R]; m[0][0] = '08/01'; del m[3]
    r = p.imp(xl('Séances', m)); check('date déplacée et ligne retirée', (r['upd'], r['del'], len(p.al())) == (1, 1, 3) and p.al()[0][1] == '2027-01-07', p.al())
    p.ev("Object.assign(S.alarms[0],{title:'MON TITRE',time:'18:30'});saveAlarms()"); r = p.imp(xl('Séances', m))
    check('mes retouches sont gardées', p.al()[0][0] == '18:30' and p.al()[0][2] == 'MON TITRE' and r['mine'] == 1, p.al())
    m[0][0] = '15/01'; p.imp(xl('Séances', m)); check('… et la nouvelle date du fichier suit', p.al()[0] == ['18:30', '2027-01-14', 'MON TITRE'], p.al())
    p.ev("openEditor(S.alarms[1].id);editorAction('delete')"); p.wait(); r = p.imp(xl('Séances', m)); check('supprimée depuis sa fiche : ne revient pas', r['add'] == 0 and len(p.al()) == 2, r)
    d2 = [['05/01', '6A', '8h30', '1', 'H4 - Rome', '★', '1'], ['19/01', '6A', '8h30', '1', 'H4 - Rome', '★', '2']]
    p = Phone(); p.imp(xl('Double', d2)); p.ev("deleteWithUndo(S.alarms[0].id)"); p.wait(); p.at('2027-01-06T10:00:00+01:00'); p.imp(xl('Double', d2))
    check('séance à deux dates : la seconde survit', [x[1] for x in p.al()] == ['2027-01-18'], p.al())
    p.imp(xl('Double', d2[1:])); check('… même si la première quitte le fichier', [x[1] for x in p.al()] == ['2027-01-18'], p.al())
    p = Phone(); p.file(xl('Dates', [[d, '6A', '8h30', '1', 'S' + str(i), '★', ''] for i, d in enumerate(['2027/01/05', '31/02', 'mardi 5 janvier', '5/1/27', 'lun. 11 janv.', '2027-02-30'])]))
    r = p.diff(); check('formats de dates', r['rows'] == ['2027-01-04', '2027-01-04', '2027-01-04', '2027-01-10'] and r['bad'] == ['31/02', '2027-02-30'], r)
    check('année affichée à l’import', '04/01/2027' in p.p.inner_text('.preview'))
def t_v1():
    p = Phone(); f = xl('Séances', R); p.imp(f)
    p.ev("S.alarms.forEach(a=>{delete a.source.base;delete a.source.day;delete a.source.orig});S.alarms[1].source.edited=true;S.alarms[1].time='19:00';saveAlarms()"); r = p.imp(f)
    check('alarmes importées par la version 1 reconnues', (r['add'], r['del']) == (0, 0) and p.al()[1][0] == '19:00' and len(p.al()) == 4, [r, p.al()])
def t_manquees():
    day = dict(title='Réveil', time='07:00', schedule=dict(type='daily', start='2026-12-01'))
    p = Phone('2026-12-20T10:00:00+01:00'); p.add(day); p.ev("S.settings.pause={from:'2026-12-20',until:'2026-12-21',scopes:[{kind:'all'}]};saveSettings()"); p.at('2026-12-22T06:00:00+01:00'); p.reload()
    check('après une pause : pas de fausse alerte', not p.ev('(S.missed||[]).length'))
    p = Phone('2026-12-20T10:00:00+01:00'); p.add({**day, 'enabled': False}); p.at('2026-12-22T10:00:00+01:00'); p.ev("document.querySelector('[data-toggle]').click()"); p.wait(); p.reload()
    check('après réactivation : pas de fausse alerte', not p.ev('(S.missed||[]).length'))
    p = Phone('2026-12-20T10:00:00+01:00'); p.add(day); p.at('2026-12-22T10:00:00+01:00'); p.reload(); check('vraie alarme manquée : signalée', p.ev('S.missed.length') == 2, p.ev('S.missed'))
def t_restauration():
    p = Phone(); p.imp(xl('Séances', R)); p.ev("S.cals=[{id:'main',name:'Actuel',days:['2027-01-05']}];saveCals()"); d = {'app': 'alarmes', 'alarms': [], 'calendars': [{'id': 'main', 'name': 'ANCIEN', 'days': ['2025-09-01']}], 'exportedAt': '2026-01-01T10:00:00Z'}
    go = "async d=>doRestore(new File([JSON.stringify(d)],'x.json'),'replace')"
    p.ans = False; p.ev(go, d); check('restauration annulée : rien ne change', p.ev('S.cals[0].name') == 'Actuel' and len(p.al()) == 4)
    p.ans = True; p.ev(go, d); check('restauration : anciennes alarmes dans la corbeille', len(p.al()) == 0 and p.ev('S.trash.length') == 4)
    b = json.loads(p.ev('backupContent()')); check('sauvegarde relisible', b['app'] == 'alarmes')
def t_base():
    p = Phone(); p.imp(xl('Séances', R)); p.p.add_init_script("if(!sessionStorage.ok){const o=IDBObjectStore.prototype.get;IDBObjectStore.prototype.get=function(k){if(k==='alarms'){const q={};setTimeout(()=>q.onerror&&q.onerror(),5);return q}return o.call(this,k)}}")
    p.reload(); check('lecture ratée : message, Android intact', p.ev('__N.plan') is None and 'n’ont pas pu être lues' in p.p.inner_text('#view'), p.p.inner_text('#view')[:80])
    p.p.screenshot(path=f'{OUT}/base.png'); p.ev("sessionStorage.ok=1"); p.reload(); check('… puis tout revient', len(p.al()) == 4)
    p.ev("DB.set('alarms',[])"); p.reload(); check('base vidée : détectée', 'n’ont pas pu être lues' in p.p.inner_text('#view'))
def t_programme():
    p = Phone()
    for i in range(12): p.add(dict(title=f'R{i}', time=f'{6 + i:02d}:00', schedule=dict(type='daily', start='2026-12-01')))
    pl = p.ev('__N.plan'); last = pl['occ'][-2]
    check('12 alarmes par jour : 400 jours programmés', len(pl['occ']) > 4700 and last[3] >= '2028-01-25', [len(pl['occ']), last]); check('date de fin affichée', '/2028' in p.ev('healthInfo().txt'), p.ev('healthInfo().txt'))
    check('identifiants uniques', len({o[0] for o in pl['occ']}) == len(pl['occ']))
    p = Phone(); p.add(SEED[3]); check('programme fini : « Tout est programmé »', p.ev('healthInfo().txt') == 'Tout est programmé'); check('jour et heure transmis', p.ev('__N.plan.occ[0].slice(3)') == ['2027-01-04', '20:00'])
def t_retour():
    p = Phone(); p.p.click('#fab'); p.p.fill('#edDesc', 'longue note'); p.ans = False; p.ev("__N.listeners.backButton()"); p.wait()
    check('retour : la saisie est protégée', len(p.dlg) == 1 and p.p.input_value('#edDesc') == 'longue note', p.dlg); p.ans = True; p.ev("__N.listeners.backButton()"); p.wait(); check('… et abandonnée si on confirme', p.ev("$('#sheet').hidden"))
    p.add(SEED[1]); n = len(p.dlg); p.ev('openEditor(S.alarms[0].id)'); p.wait(500); p.ev("__N.listeners.backButton()"); p.wait(); check('rien de changé : pas de question', len(p.dlg) == n and p.ev("$('#sheet').hidden"), p.dlg)
    p.ev("__N.listeners.backButton()"); check('retour à la racine : quitte', p.ev('__N.min') == 1)
def t_sauvegarde():
    p = Phone(); p.add(SEED[1]); p.ev('autoBackup(false)'); p.wait(); p.ev('autoBackup(false)'); p.wait(); f = p.ev('__N.files'); check('sauvegarde hebdomadaire, une seule fois', len(f) == 1 and f[0]['name'] == 'alarmes-auto-2026-12-22.json' and len(json.loads(f[0]['content'])['alarms']) == 1, len(f))
    p.at('2026-12-30T10:00:00+01:00'); p.ev('autoBackup(false)'); p.wait(); check('… refaite 8 jours après', len(p.ev('__N.files')) == 2)
def t_maj():
    v = {'version': '9.0.0', 'natif': 43}
    p = Phone(version=v); p.wait(5600); check('rien touché : appliquée seule', p.ev('__N.lu') == ['ready', 'dl 9.0.0', 'next 9.0.0', 'reload'], p.ev('__N.lu'))
    p = Phone(version=v); p.p.click('[data-tab=calendar]'); p.wait(5600); check('écran touché : bandeau, sans redémarrer', 'reload' not in p.ev('__N.lu') and p.p.locator('#majBar').is_visible(), p.ev('__N.lu')); p.p.screenshot(path=f'{OUT}/maj.png')
    p.p.click('#majBar'); p.wait(); check('… bouton Redémarrer', p.ev('__N.lu')[-1] == 'reload')
    p = Phone(version={'version': '3.0.0', 'natif': 120}); p.add(SEED[1]); p.p.click('[data-tab=calendar]'); p.wait(5600); p.p.click('#majBar'); p.wait(); check('nouvel APK : sauvegarde d’abord', p.ev('__N.apk&&__N.apk.name') == 'A.apk' and len(p.ev('__N.files')) >= 1)
    p = Phone(version={'version': '2.0.0', 'natif': 43}); p.ev("go('settings')"); p.wait(); p.p.click('[data-set=checkupdate]'); p.wait(500); check('déjà à jour', 'dernière version' in p.p.inner_text('#toast'), p.p.inner_text('#toast'))
    p = Phone(); p.ev("go('settings')"); p.wait(); p.p.click('[data-set=checkupdate]'); p.wait(500); check('sans réseau : message, pas de « à jour »', 'impossible' in p.p.inner_text('#toast'), p.p.inner_text('#toast'))
AXE = next(iter(glob.glob('/home/claude/audit/t/node_modules/axe-core/axe.min.js') + glob.glob('node_modules/axe-core/axe.min.js')), None)
SMALL = "()=>[...document.querySelectorAll('button,a,input:not([type=hidden]):not([type=checkbox]):not([type=color]),select,.switch')].filter(e=>e.offsetParent&&(document.querySelector('#sheet').hidden||e.closest('#sheet'))&&!e.closest('.cal-grid')).map(e=>{const r=e.getBoundingClientRect();return[Math.round(r.width),Math.round(r.height),(e.innerText||e.ariaLabel||e.className||'').slice(0,25)]}).filter(x=>x[0]&&(x[0]<40||x[1]<43)&&!/^.photos/.test(x[2]))"
OVER = "()=>[...document.querySelectorAll('body *')].filter(e=>e.offsetParent&&!e.closest('.preview')&&e.getBoundingClientRect().right>innerWidth+1).map(e=>e.className+'|'+(e.innerText||'').slice(0,30)).slice(0,5)"
BIG = "()=>{const l=[...document.querySelectorAll('body *')].map(e=>[e,parseFloat(getComputedStyle(e).fontSize)]);l.forEach(([e,f])=>e.style.fontSize=f*1.3+'px')}"
SCREENS = dict(liste="go('list')", calendrier="go('calendar')", minuteur="go('timer')", reglages="go('settings')", detail="openDetail(S.alarms[1].id)", editeur="openEditor(S.alarms[1].id)", nouvelle="openEditor(null)", selection="S.sel.add(S.alarms[1].id);S.selMode=true;refreshView()", commande="openCommand()", pause="openPause()", rapide="openQuick()")
def t_ecrans():
    for mode in ('clair', 'sombre', 'grand'):
        for n, js in SCREENS.items():
            p = Phone(dark=mode == 'sombre')
            for a in SEED: p.add(a)
            p.wait(2700); p.ev(js); p.wait(350)
            if mode == 'grand': p.ev(BIG); p.wait(150)
            p.p.screenshot(path=f'{OUT}/{n}-{mode}.png'); o = p.ev(OVER)
            if o or p.err: check(f'{n} {mode} : rien ne déborde', False, [o, p.err])
            if mode != 'grand':
                sm = p.ev(SMALL)
                if sm and mode == 'clair': check(f'{n} : boutons assez grands', False, sm)
                if AXE:
                    p.ev(open(AXE).read() + ';0'); r = p.ev("axe.run(document,{runOnly:['wcag2a','wcag2aa']}).then(r=>r.violations.filter(v=>v.id!='scrollable-region-focusable'&&v.id!='meta-viewport').map(v=>[v.id,v.nodes.slice(0,3).map(n=>[n.target[0],(n.any[0]&&n.any[0].data&&n.any[0].data.contrastRatio)||''])]))")
                    check(f'{n} {mode} : accessibilité', not r, r)
            p.c.close()
with sync_playwright() as pw:
    exe = glob.glob('/opt/pw-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell')
    B = pw.chromium.launch(executable_path=exe[0] if exe else None)
    only = sys.argv[2:]
    for n, f in list(globals().items()):
        if n.startswith('t_') and (not only or n in only):
            print(n)
            try: f()
            except Exception as e: check(n, False, 'exception ' + str(e)[:300])
print(f'{ok} réussis, {ko} ratés'); sys.exit(1 if ko else 0)
