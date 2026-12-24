#!/usr/bin/env python3
"""البيع والذمة بالدولار والدينار، على قاعدة جديدة: api_usd.py <http://127.0.0.1:PORT>"""
import json, sys, urllib.request, urllib.error, http.cookiejar
B = sys.argv[1]; ok = bad = 0
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
def A(m, p, b=None, err=False):
    r = urllib.request.Request(B + p, method=m, data=None if b is None else json.dumps(b).encode(), headers={'Content-Type': 'application/json'})
    try: d = json.loads(op.open(r).read() or b'{}')
    except urllib.error.HTTPError as e:
        t = e.read().decode()
        if err: return e.code, t
        raise SystemExit(f'{m} {p} -> {e.code} {t}')
    return (200, d) if err else d
def T(name, got, exp):
    global ok, bad
    if got == exp: ok += 1; print('✓', name, got)
    else: bad += 1; print('✗✗', name, 'got', got, 'expected', exp)
A('POST', '/api/auth/setup', {'company_name': 'اختبار', 'username': 'admin', 'password': '1234', 'full_name': 'المدير'})
A('POST', '/api/auth/login', {'username': 'admin', 'password': '1234'})
def box():
    b = next(x for x in A('GET', '/api/finance/boxes')['rows'] if x['id'] == 1); return (b['balance_iqd'], round(b['balance_usd'], 2))
acc = lambda c: A('GET', f'/api/pos/customers/{c}/account')
def bal(c):
    x = acc(c)['customer']; return (x['balance_iqd'], x['balance_usd'])
cap = lambda: A('GET', '/api/capital')['live']
inv = lambda c, cart: next(x for x in acc(c)['invoices'] if x['cart_id'] == cart)
R = lambda pid, u, n, pr, **k: {'product_id': pid, 'unit': u, 'qty': n, 'price': pr, **k}
pos = lambda c, pt, rows, **k: A('POST', '/api/pos/invoice', {'customer': {'id': c}, 'payment_type': pt, 'rows': rows, **k})
pay = lambda c, **k: A('POST', f'/api/pos/customers/{c}/payments', k)
keep = lambda l, n, pr, **k: {'order_id': l['id'], 'product_id': l['product_id'], 'unit': 'piece' if l['is_piece_sale'] else 'carton', 'qty': n, 'price': pr, **k}
sup = A('POST', '/api/suppliers', {'name': 'مورد', 'code': 'SUP', 'phone': '07700000001'})['id']
p = A('POST', '/api/products', {'sku': 'X1', 'name': 'كماشة', 'supplier_id': sup, 'pack_size': 12, 'unit_cost': 3000, 'sell_price_iqd': 48000, 'unit_price_iqd': 4500, 'sell_price_usd': 33.5, 'unit_price_usd': 3.25})['id']
q = A('POST', '/api/products', {'sku': 'X2', 'name': 'مفك', 'supplier_id': sup, 'pack_size': 10, 'unit_cost': 1000, 'sell_price_iqd': 15000})['id']
P = {x['id']: x for x in A('GET', '/api/pos/products')['rows']}
T('سعر الدولار على المادة', (P[p]['sell_price_usd'], P[p]['unit_price_usd'], P[q]['sell_price_usd']), (33.5, 3.25, None))
A('PUT', f'/api/products/{p}', {'sell_price_usd': ''}); A('PUT', f'/api/products/{p}', {'sell_price_usd': 34}); T('تعديل سعر الدولار وحده', {k: v for k, v in next(x for x in A('GET', '/api/pos/products')['rows'] if x['id'] == p).items() if k in ('sell_price_iqd', 'unit_price_iqd', 'sell_price_usd', 'unit_price_usd')}, {'sell_price_iqd': 48000, 'unit_price_iqd': 4500, 'sell_price_usd': 34, 'unit_price_usd': 3.25})
A('POST', '/api/purchases', {'supplier_id': sup, 'invoice_type': 'confirmed_direct', 'warehouse_id': 1, 'items': [{'product_id': p, 'qty': 50, 'pack_size': 12, 'currency': 'IQD', 'unit_cost': 3000}, {'product_id': q, 'qty': 50, 'pack_size': 10, 'currency': 'IQD', 'unit_cost': 1000}]})
c = A('POST', '/api/customers', {'name': 'أبو علي', 'phone': '07701234567'})['id']; W = A('GET', '/api/pos/customers')['walkin_id']
c0 = cap()['capital_iqd']
# 1) فاتورة آجلة بالدولار + فاتورة آجلة بالدينار ⇒ ذمتان منفصلتان
u1 = pos(c, 'CREDIT', [R(p, 'carton', 2, 33.5, line_discount=1.25), R(p, 'piece', 5, 3.25)], currency='USD', rate=1500, discount=2)
T('دولار آجل: 67 − 1.25 + 16.25 − 2', (bal(c), box()), ((0, 80.0), (0, 0)))
v = inv(c, u1['cart_id']); T('الفاتورة بعملتها', (v['currency'], v['rate'], v['total'], v['total_iqd'], v['status']), ('USD', 1500, 80.0, 120000, 'UNPAID'))
T('مجموع الأسطر = الفاتورة', (round(sum(l['money']['total'] for l in v['lines']), 2), [l['money']['unit'] for l in sorted(v['lines'], key=lambda x: x['id'])]), (80.0, [33.5, 39.0]))
i1 = pos(c, 'CREDIT', [R(p, 'carton', 1, 48000)]); T('دينار آجل بجانبها', bal(c), (48000, 80.0))
T('ربح الفاتورة الدولارية بسعر يومها', cap()['capital_iqd'] - c0, 120000 - 29 * 3000 + 48000 - 36000)
# 2) التسديدات الأربعة
pay(c, amount=30.5, currency='USD', debt_currency='USD', rate=1500); T('دولار على ذمة الدولار', (bal(c), box()), ((48000, 49.5), (0, 30.5)))
pay(c, amount=15000, currency='IQD', debt_currency='USD', rate=1520); T('دينار على ذمة الدولار (1520)', (bal(c), box()), ((48000, 39.63), (15000, 30.5)))
pay(c, amount=10, currency='USD', rate=1500); T('دولار على ذمة الدينار', (bal(c), box()), ((33000, 39.63), (15000, 40.5)))
pay(c, amount=8000); T('دينار على ذمة الدينار', (bal(c), box()), ((25000, 39.63), (23000, 40.5)))
T('حالة كل فاتورة من ذمتها', [(inv(c, x['cart_id'])['status'], inv(c, x['cart_id'])['paid']) for x in (u1, i1)], [('PARTIAL', 40.37), ('PARTIAL', 23000)])
w = pay(c, amount=0.63, is_waiver=True, debt_currency='USD', rate=1500)['id']; T('سماح بالدولار بلا صندوق', (bal(c), box()), ((25000, 39.0), (23000, 40.5)))
A('PUT', f'/api/pos/waivers/{w}', {'amount': 1.63}); T('تعديل السماح', bal(c), (25000, 38.0))
w2 = pay(c, amount=1000, is_waiver=True)['id']; T('سماح بالدينار لا يمس الدولار', bal(c), (24000, 38.0)); A('DELETE', f'/api/pos/payments/{w2}')
# 3) تعديل الدفعات من شاشتها ومن المالية
ps = {(x['currency'], x['debt_currency']): x for x in acc(c)['payments'] if not x['is_waiver']}
A('PUT', f"/api/pos/payments/{ps[('IQD', 'USD')]['id']}", {'amount': 30400}); T('تعديل دفعة دينار على ذمة الدولار', (bal(c), box()), ((25000, 27.87), (38400, 40.5)))
A('PUT', f"/api/finance/movements/{ps[('IQD', 'USD')]['cash_tx_id']}", {'amount': 15200}); T('تعديلها من المالية', (bal(c), box()), ((25000, 37.87), (23200, 40.5)))
A('PUT', f"/api/finance/movements/{ps[('USD', 'USD')]['cash_tx_id']}", {'amount': 30}); T('تعديل دفعة دولار من المالية', (bal(c), box()), ((25000, 38.37), (23200, 40.0)))
A('DELETE', f"/api/pos/payments/{ps[('IQD', 'USD')]['id']}"); T('حذف الدفعة', (bal(c), box()), ((25000, 48.37), (8000, 40.0)))
# 4) تعديل الفاتورة الدولارية الآجلة
v = inv(c, u1['cart_id']); L = sorted(v['lines'], key=lambda x: x['id']); s0 = v['total']
e = A('PUT', f"/api/pos/invoices/{u1['cart_id']}", {'payment_type': 'CREDIT', 'currency': 'USD', 'rate': 1500, 'rows': [keep(L[0], 2, 33.5), keep(L[1], 3, 3.25), R(q, 'carton', 1, 10.1)]})
T('إرجاع قطعتين وإضافة مادة', (inv(c, u1['cart_id'])['total'], bal(c), e['edited'], e['created']), (round(67 + 9.75 + 10.1, 2), (25000, round(48.37 - 80 + 86.85, 2)), 2, 1))
e = A('PUT', f"/api/pos/invoices/{u1['cart_id']}", {'payment_type': 'CREDIT', 'rows': [keep(l, l['total_pieces'] or l['qty'], round(l['money']['unit'] / (12 if l['is_piece_sale'] else 1), 3)) for l in inv(c, u1['cart_id'])['lines']]})
T('حفظ بلا تغيير لا يسجّل تعديلاً', (e['edited'], e['created'], e['removed']), (0, 0, 0))
e = A('PUT', f"/api/pos/invoices/{u1['cart_id']}", {'payment_type': 'CREDIT', 'rate': 1600, 'rows': [keep(l, l['total_pieces'] or l['qty'], round(l['money']['unit'] / (12 if l['is_piece_sale'] else 1), 3)) for l in inv(c, u1['cart_id'])['lines']]})
T('تغيير سعر الصرف يغيّر المعادل لا الدين', (inv(c, u1['cart_id'])['total'], inv(c, u1['cart_id'])['total_iqd'], bal(c)), (86.85, 138960, (25000, 55.22)))
# 5) نقدي بالدولار: صندوق الدولار، زيادة/نقصان/آجل/نقدي/حذف
b0 = box(); d0 = bal(W); n = pos(W, 'CASH', [R(p, 'carton', 1, 33.5), R(q, 'piece', 3, 1.015)], currency='USD', rate=1500)['cart_id']
T('نقدي بالدولار', (box(), bal(W), inv(W, n)['status'], inv(W, n)['total']), ((b0[0], round(b0[1] + 36.55, 2)), (0, 0), 'PAID', 36.55))
L = sorted(inv(W, n)['lines'], key=lambda x: x['id'])
e = A('PUT', f'/api/pos/invoices/{n}', {'payment_type': 'CASH', 'currency': 'USD', 'rate': 1500, 'rows': [keep(L[0], 2, 33.5)]}); T('زيادة: يُقبض الفرق بالدولار', (e['cash_usd'], e['cash_iqd'], box()), (30.45, 0, (b0[0], round(b0[1] + 67, 2))))
L = [l for l in inv(W, n)['lines'] if l['status'] != 'CANCELLED']
e = A('PUT', f'/api/pos/invoices/{n}', {'payment_type': 'CASH', 'currency': 'USD', 'rate': 1500, 'discount': 0.5, 'rows': [keep(L[0], 1, 33.5)]}); T('نقصان مع خصم', (e['cash_usd'], box(), bal(W)), (-34.0, (b0[0], round(b0[1] + 33, 2)), (0, 0)))
e = A('POST', f'/api/pos/invoices/{n}/cancel', {}); T('حذفها يرجع الدولار', (e['cash_usd'], e['cash_iqd'], box(), bal(W)), (-33.0, 0, b0, (0, 0)))
# 6) تبديل عملة فاتورة
k = pos(c, 'CASH', [R(p, 'carton', 1, 48000)])['cart_id']; b1 = box(); d1 = bal(c); L = inv(c, k)['lines']
e = A('PUT', f'/api/pos/invoices/{k}', {'payment_type': 'CASH', 'currency': 'USD', 'rate': 1500, 'rows': [keep(L[0], 1, 32)]})
T('نقدي دينار ⇐ دولار', (e['cash_iqd'], e['cash_usd'], box(), bal(c), inv(c, k)['status'], inv(c, k)['currency']), (-48000, 32, (b1[0] - 48000, round(b1[1] + 32, 2)), d1, 'PAID', 'USD'))
e = A('PUT', f'/api/pos/invoices/{k}', {'payment_type': 'CREDIT', 'currency': 'USD', 'rate': 1500, 'rows': [keep(L[0], 1, 32)]}); T('نقدي ⇐ آجل بالدولار', (e['cash_usd'], box()[1], bal(c)), (-32, b1[1], (d1[0], round(d1[1] + 32, 2))))
e = A('PUT', f'/api/pos/invoices/{k}', {'payment_type': 'CREDIT', 'currency': 'IQD', 'rows': [keep(L[0], 1, 48000)]}); T('آجل دولار ⇐ آجل دينار', (e['cash_usd'], e['cash_iqd'], bal(c)), (0, 0, (d1[0] + 48000, d1[1])))
o = inv(c, k)['lines'][0]; T('لا بقايا دولار على السطر', (o['currency'], o['rate'], o['total_cur'], o['total_iqd']), ('IQD', None, None, 48000))
e = A('PUT', f'/api/pos/invoices/{k}', {'payment_type': 'CASH', 'currency': 'USD', 'rate': 1500, 'rows': [keep(L[0], 1, 32)]}); T('آجل دينار ⇐ نقدي دولار', (e['cash_usd'], e['cash_iqd'], bal(c)), (32, 0, d1))
A('POST', f'/api/pos/invoices/{k}/cancel', {}); T('بعد حذفها رجع كل شيء', (bal(c), box()), (d1, (b1[0] - 48000, b1[1])))
# 7) القوائم والكشوف
d = A('GET', '/api/pos/customers?filter=due'); T('المدينون: مجموعان منفصلان', (d['debt'], [(x['id'], x['balance_iqd'], x['balance_usd']) for x in d['rows']]), ({'count': 1, 'total': 25000, 'total_usd': 55.22, 'late': 0}, [(c, 25000, 55.22)]))
c2 = A('POST', '/api/customers', {'name': 'دولار فقط', 'phone': '07701234568'})['id']; pos(c2, 'CREDIT', [R(p, 'carton', 3, 33.5)], currency='USD', rate=1500)
d = A('GET', '/api/pos/customers?filter=due'); T('الأعلى ديناً بالمعادل أولاً', [x['id'] for x in d['rows']], [c2, c]); T('آخر فاتورة على البطاقة بعملتها', (d['rows'][0]['last_invoice_total'], d['rows'][0]['last_invoice_currency']), (100.5, 'USD'))
g = A('GET', '/api/reports/debtors'); T('كشف المدينين', (g['total'], g['total_usd'], len(g['rows'])), (25000, 155.72, 2))
s = A('GET', '/api/reports/summary'); T('ملخص التقارير', (s['debt_total'], s['debt_total_usd'], s['debt_count'], s['sales_usd']), (25000, 155.72, 2, round(86.85 + 100.5, 2)))
k = cap(); T('رأس المال: الديون بالمعادل', (k['assets']['customer_debts_iqd'], k['assets']['customer_debts_usd'], k['assets']['cash_usd']), (25000 + round(155.72 * 1500), 155.72, box()[1]))
li = A('GET', '/api/pos/invoices?limit=50')['rows']; T('كل القوائم بعملتها', sorted((x['currency'], x['total'], x['status']) for x in li), sorted([('USD', 86.85, 'PARTIAL'), ('IQD', 48000, 'PARTIAL'), ('USD', 100.5, 'UNPAID')]))
T('آخر سعر لكل عملة وحدها', (acc(c)['last_prices']['carton'].get(str(p)), acc(c)['last_prices_usd']['carton'].get(str(p)), acc(c)['last_prices_usd']['piece'].get(str(p))), (48000, 33.5, 3.25))
T('سعر الصرف غير المكتوب يؤخذ من الإعدادات', inv(c2, pos(c2, 'CREDIT', [R(q, 'carton', 1, 10)], currency='USD')['cart_id'])['rate'], 1500)
T('خصم أكبر من المبلغ مرفوض', A('POST', '/api/pos/invoice', {'customer': {'id': c2}, 'payment_type': 'CREDIT', 'currency': 'USD', 'rate': 1500, 'discount': 11, 'rows': [R(q, 'carton', 1, 10)]}, err=True)[0], 400)
T('زبون نقدي لا يأخذ بالآجل بالدولار', A('POST', '/api/pos/invoice', {'customer': {'id': W}, 'payment_type': 'CREDIT', 'currency': 'USD', 'rows': [R(q, 'carton', 1, 10)]}, err=True)[0], 400)
T('سجل التعديلات يذكر العملة', any('العملة: دينار → دولار' in (x['note'] or '') for x in A('GET', '/api/pos/audit')['rows']), True)
rc = A('GET', '/api/finance/receipts')['rows']; T('سندات القبض تحمل الذمة', all('debt_currency' in x for x in rc), True)
for u in ('/api/records/receipts', '/api/finance/movements', '/api/finance/logs/discounts', '/api/finance/logs/below-cost', '/api/reports/daily', '/api/reports/products', f'/api/customers/{c}'): T('يفتح ' + u, A('GET', u, err=True)[0], 200)
sc = lambda i: acc(i)['customer']['sale_currency']
c3 = A('POST', '/api/customers', {'name': 'ثابت', 'phone': '07701234569'})['id']; T('زبون جديد: دينار', sc(c3), 'IQD')
k3 = pos(c3, 'CREDIT', [R(q, 'carton', 1, 10)], currency='USD', rate=1500)['cart_id']; T('بعد فاتورة دولار: دولار', sc(c3), 'USD')
A('PUT', f'/api/pos/customers/{c3}/currency', {'currency': 'IQD'}); T('تبديل بلا حفظ فاتورة', sc(c3), 'IQD')
l3 = inv(c3, k3)['lines'][0]; A('PUT', f'/api/pos/invoices/{k3}', {'payment_type': 'CREDIT', 'rows': [keep(l3, 2, 10)]}); T('تعديل فاتورة قديمة بلا تبديل لا يغيّر الاختيار', sc(c3), 'IQD')
A('PUT', f'/api/customers/{c3}', {'name': 'ثابت 2'}); pos(c3, 'CREDIT', [R(q, 'carton', 1, 10)], currency='USD', rate=1500); T('تعديل بيانات الزبون لا يمسه، وآخر فاتورة تثبّته', sc(c3), 'USD')
pos(W, 'CASH', [R(q, 'piece', 1, 1)], currency='USD', rate=1500); A('PUT', f'/api/pos/customers/{W}/currency', {'currency': 'USD'}); T('الزبون النقدي لا يُحفظ له', sc(W), 'IQD')
print(f'\nنجح {ok} · فشل {bad}')
