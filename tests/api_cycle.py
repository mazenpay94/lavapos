#!/usr/bin/env python3
"""اختبار الدورة الكاملة بالأرقام على قاعدة جديدة: api_cycle.py <http://127.0.0.1:PORT>"""
import json, sys, urllib.request, urllib.error, http.cookiejar
B = sys.argv[1]; ok = bad = 0
class U:
    def __init__(s): s.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    def __call__(s, m, p, b=None, err=False):
        r = urllib.request.Request(B + p, method=m, data=None if b is None else json.dumps(b).encode(), headers={'Content-Type': 'application/json'})
        try: d = json.loads(s.op.open(r).read() or b'{}')
        except urllib.error.HTTPError as e:
            t = e.read().decode()
            if err: return e.code, t
            raise SystemExit(f'{m} {p} -> {e.code} {t}')
        return (200, d) if err else d
A = U()
def T(name, got, exp):
    global ok, bad
    if got == exp: ok += 1; print('✓', name, got)
    else: bad += 1; print('✗✗', name, 'got', got, 'expected', exp)
A('POST', '/api/auth/setup', {'company_name': 'اختبار', 'username': 'admin', 'password': '1234', 'full_name': 'المدير'})
A('POST', '/api/auth/login', {'username': 'admin', 'password': '1234'})
box = lambda i=1: next(b for b in A('GET', '/api/finance/boxes')['rows'] if b['id'] == i)['balance_iqd']
def stock(pid, w=1):
    r = [x for x in A('GET', '/api/inventory/balance')['rows'] if x['product_id'] == pid and x['warehouse_id'] == w]
    if not r: return (0, 0)
    x = r[0]; k = [x.get(c) for c in ('cartons', 'balance', 'qty') if x.get(c) is not None]; l = [x.get(c) for c in ('pieces_remaining', 'loose_pieces') if x.get(c) is not None]
    return (k[0], l[0] if l else 0)
bal = lambda c: A('GET', f'/api/customers/{c}')['customer']['balance_iqd']
cap = lambda: A('GET', '/api/capital')['live']['capital_iqd']
rep = lambda: A('GET', '/api/reports/summary')
sup = A('POST', '/api/suppliers', {'name': 'مورد', 'code': 'SUP', 'phone': '07700000001'})['id']
# المادة: كارتون 12 قطعة، كلفة القطعة 3,000 ⇒ الكارتون 36,000؛ بيع الكارتون 48,000 والقطعة 4,500 (مستقل: 48,000÷12 = 4,000)
p = A('POST', '/api/products', {'sku': 'X1', 'name': 'كماشة', 'supplier_id': sup, 'pack_size': 12, 'unit_cost': 3000, 'sell_price_iqd': 48000, 'unit_price_iqd': 4500})['id']
q = A('POST', '/api/products', {'sku': 'X2', 'name': 'مفك', 'supplier_id': sup, 'pack_size': 10, 'unit_cost': 1000, 'sell_price_iqd': 15250})['id']
P = lambda i: next(x for x in A('GET', '/api/pos/products')['rows'] if x['id'] == i)
T('سعر القطعة المستقل', P(p)['unit_price_iqd'], 4500)
T('سعر القطعة المحسوب (بلا شرط مضاعف 500)', P(q)['unit_price_iqd'], 1525)
A('PUT', f'/api/products/{p}', {'is_active': True}); T('تعديل جزئي لا يمس سعر القطعة', P(p)['unit_price_iqd'], 4500)
A('PUT', f'/api/products/{p}', {'sell_price_iqd': 50000}); T('تغيير سعر الكارتون لا يمس سعر القطعة المستقل', P(p)['unit_price_iqd'], 4500)
A('PUT', f'/api/products/{p}', {'sell_price_iqd': 48000})
A('PUT', f'/api/products/{q}', {'sell_price_iqd': 16000}); T('سعر القطعة المحسوب يتبع الكارتون', P(q)['unit_price_iqd'], 1600)
A('POST', '/api/finance/deposit', {'box_id': 1, 'amount': 1000000, 'notes': 'رأس مال'})
T('رأس المال بعد الإيداع', cap(), 1000000)
# شراء 10 كراتين + استلام جزئي ثم كامل
inv = A('POST', '/api/purchases', {'supplier_id': sup, 'invoice_type': 'confirmed_pending', 'items': [{'product_id': p, 'qty': 10, 'pack_size': 12, 'currency': 'IQD', 'unit_cost': 3000}]})['id']
T('عدّاد الاستلام', A('GET', '/api/shop/counters')['receipts_pending'], 1)
it = next(x for x in A('GET', '/api/inventory/receipts/pending')['rows'] if x['id'] == inv)['items'][0]['id']
A('POST', '/api/inventory/receipts', {'purchase_invoice_id': inv, 'warehouse_id': 1, 'items': [{'item_id': it, 'qty': 4}]})
T('استلام جزئي', stock(p), (4, 0)); T('العدّاد باقٍ', A('GET', '/api/shop/counters')['receipts_pending'], 1)
A('POST', '/api/inventory/receipts', {'purchase_invoice_id': inv, 'warehouse_id': 1, 'items': [{'item_id': it, 'qty': 6}]})
T('استلام كامل', stock(p), (10, 0)); T('العدّاد صفر', A('GET', '/api/shop/counters')['receipts_pending'], 0)
T('رأس المال لا يتغيّر بالشراء بالدين', cap(), 1000000)
A('POST', f'/api/purchases/{inv}/pay', {'amount': 360000, 'currency': 'IQD', 'box_id': 1})
T('الصندوق بعد دفع المورد', box(), 640000); T('رأس المال بعد الدفع', cap(), 1000000)
W = A('GET', '/api/pos/customers')['walkin_id']
pos = lambda c, pt, rows, **k: A('POST', '/api/pos/invoice', {'customer': {'id': c}, 'payment_type': pt, 'rows': rows, **k})
R = lambda pid, u, n, pr, **k: {'product_id': pid, 'unit': u, 'qty': n, 'price': pr, **k}
carts = lambda c: A('GET', f'/api/pos/customers/{c}/account')
def lastcart(c):
    iv = [x for x in carts(c)['invoices'] if any(l['status'] != 'CANCELLED' for l in x['lines'])]
    iv = max(iv, key=lambda x: max(l['id'] for l in x['lines']))
    return iv['cart_id'], [l for l in iv['lines'] if l['status'] != 'CANCELLED']
# 1) بيع نقدي سريع: كارتون + 5 قطع = 48,000 + 22,500
r = pos(W, 'CASH', [R(p, 'carton', 1, 48000), R(p, 'piece', 5, 4500)])
T('المخزون بعد كارتون + 5 قطع (يفتح كارتوناً)', stock(p), (8, 7)); T('الصندوق', box(), 640000 + 70500); T('رصيد الزبون النقدي', bal(W), 0)
T('رأس المال = الربح', cap(), 1000000 + 70500 - 17 * 3000)
T('بيع آجل لزبون نقدي مرفوض', A('POST', '/api/pos/invoice', {'customer': {'id': W}, 'payment_type': 'CREDIT', 'rows': [R(p, 'carton', 1, 48000)]}, err=True)[0], 400)
# 2) بيع آجل
c = A('POST', '/api/customers', {'name': 'أبو علي', 'phone': '07701234567', 'city': 'العشار'})['id']
pos(c, 'CREDIT', [R(p, 'carton', 2, 47000), R(p, 'piece', 7, 4500)])
T('دين الزبون', bal(c), 94000 + 31500); T('المخزون', stock(p), (6, 0)); T('الصندوق لا يتغيّر بالآجل', box(), 710500)
d = A('GET', '/api/pos/customers?filter=due'); T('قائمة المدينين', [(x['id'], x['balance_iqd']) for x in d['rows']], [(c, 125500)]); T('مجموع الديون', d['debt']['total'], 125500)
T('آخر سعر للكارتون والقطعة منفصلان', (carts(c)['last_prices']['carton'].get(str(p)), carts(c)['last_prices']['piece'].get(str(p))), (47000, 4500))
# 3) تسديد + سماح
A('POST', f'/api/pos/customers/{c}/payments', {'amount': 100000, 'currency': 'IQD'}); T('بعد التسديد', (bal(c), box()), (25500, 810500))
cp = cap()
# 4) إرجاع 3 قطع من الفاتورة الآجلة (تعديل)
ct, ls = lastcart(c)
pl = next(x for x in ls if x['is_piece_sale']); cl = next(x for x in ls if not x['is_piece_sale'])
keep = lambda x, n, pr, u: {'id': x['id'], 'order_id': x['id'], 'product_id': x['product_id'], 'unit': u, 'qty': n, 'price': pr}
e = A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CREDIT', 'rows': [keep(cl, 2, 47000, 'carton'), keep(pl, 4, 4500, 'piece')]})
T('إرجاع 3 قطع: الدين', bal(c), 25500 - 13500); T('إرجاع 3 قطع: المخزون', stock(p), (6, 3)); T('لا حركة صندوق بالآجل', (e['cash_iqd'], box()), (0, 810500)); T('رأس المال ينقص بربح القطع فقط', cp - cap(), 3 * 1500)
code0 = next(v for v in carts(c)['invoices'] if v['cart_id'] == ct)['order_code']
A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CREDIT', 'rows': [keep(pl, 4, 4500, 'piece')]}); T('رقم الفاتورة ثابت بعد إرجاع مادتها الأولى', next(v for v in carts(c)['invoices'] if v['cart_id'] == ct)['order_code'], code0)
A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CREDIT', 'rows': [keep(pl, 4, 4500, 'piece'), R(p, 'carton', 2, 47000)]}); T('إعادة المادة: الدين والمخزون', (bal(c), stock(p)), (12000, (6, 3)))
# 5) فاتورة نقدية: زيادة/نقصان/تحويل/إلغاء
pos(W, 'CASH', [R(p, 'carton', 1, 48000)]); b0 = box(); s0 = stock(p)
ct, ls = lastcart(W); x = ls[0]
e = A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CASH', 'rows': [keep(x, 2, 48000, 'carton')]}); T('زيادة كارتون بالنقدي', (e['cash_iqd'], box() - b0, bal(W)), (48000, 48000, 0))
ct2, ls = lastcart(W); x = ls[0]
e = A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CASH', 'rows': [keep(x, 1, 46000, 'carton')]}); T('إرجاع كارتون وخصم 2,000', (e['cash_iqd'], box() - b0, bal(W), stock(p)), (-50000, -2000, 0, s0))
T('تحويل النقدي لآجل على زبون نقدي مرفوض', A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CREDIT', 'rows': [keep(x, 1, 46000, 'carton')]}, err=True)[0], 400)
e = A('POST', f'/api/pos/invoices/{ct}/cancel', {}); T('إلغاء الفاتورة النقدية يرجع المبلغ', (e.get('cash_iqd'), box() - b0, bal(W), stock(p)), (-46000, -48000, 0, (s0[0] + 1, s0[1])))
# 6) نقدي ↔ آجل لزبون باسمه
pos(c, 'CASH', [R(p, 'carton', 1, 48000)]); b1 = box(); d1 = bal(c); ct, ls = lastcart(c); x = ls[0]
e = A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CREDIT', 'rows': [keep(x, 1, 48000, 'carton')]}); T('نقدي ⇐ آجل', (e['cash_iqd'], box() - b1, bal(c) - d1), (-48000, -48000, 48000))
e = A('PUT', f'/api/pos/invoices/{ct}', {'payment_type': 'CASH', 'rows': [keep(x, 1, 48000, 'carton')]}); T('آجل ⇐ نقدي', (e['cash_iqd'], box() - b1, bal(c) - d1), (48000, 0, 0))
# 7) لا مرتجعات ولا استرداد: المسار محذوف والدفعة السالبة مرفوضة، وحذف الفاتورة يعيد مبلغها ومخزونها
rec = next(z for z in A('GET', '/api/finance/receipts')['rows'] if z['amount_iqd'] == 48000)
T('لا استرداد للسند', A('POST', f"/api/finance/receipts/{rec['id']}/refund", {}, err=True)[0], 404)
T('لا دفعة سالبة', [A('POST', f'/api/pos/customers/{c}/payments', {'amount': -5000, **k}, err=True)[0] for k in ({}, {'currency': 'USD', 'rate': 1500})], [400, 400])
b2 = box(); s2 = stock(p); T('الصندوق والذمة لم يتغيّرا', (b2 - b1, bal(c) - d1), (0, 0))
e = A('POST', f'/api/pos/invoices/{ct}/cancel', {}); T('حذف الفاتورة يعيد مبلغها ومخزونها', (e.get('cash_iqd'), box() - b2, bal(c) - d1, stock(p)), (-48000, -48000, 0, (s2[0] + 1, s2[1])))
T('حذفها ثانيةً مرفوض', A('POST', f'/api/pos/invoices/{ct}/cancel', {}, err=True)[0], 404)
# 8) بيع بالسالب من مادة بلا رصيد ثم شراؤها
b3 = cap(); pos(W, 'CASH', [R(q, 'piece', 3, 1600)]); T('بيع بالسالب (قطع)', stock(q)[0] * 10 + stock(q)[1], -3); T('ربحه محسوب من كلفة المادة', cap() - b3, 3 * 600)
i2 = A('POST', '/api/purchases', {'supplier_id': sup, 'invoice_type': 'confirmed_direct', 'warehouse_id': 1, 'items': [{'product_id': q, 'qty': 2, 'pack_size': 10, 'currency': 'IQD', 'unit_cost': 1000}]})
T('الشراء المباشر يسدّ السالب', stock(q), (1, 7)); T('رأس المال بعد سدّ السالب', cap() - b3, 1800)
# 9) مصروف + التقارير
A('POST', '/api/finance/expense', {'box_id': 1, 'amount': 20000, 'category': 'RENT', 'notes': 'كهرباء'})
A('POST', f'/api/pos/customers/{c}/payments', {'amount': 2000, 'is_waiver': True, 'waiver': True, 'notes': 'سماح'}) if False else None
s = rep(); print('  ', {k: s[k] for k in ('invoices', 'sales', 'cash_sales', 'credit_sales', 'cost', 'gross_profit', 'expenses', 'net_profit', 'collected', 'debt_total')})
T('صافي الربح = زيادة رأس المال', s['net_profit'], cap() - 1000000); T('المقبوض = الديون المسددة + النقدي', s['collected'], s['sales'] - s['debt_total'])
T('كشف المدينين = مجموع الديون', A('GET', '/api/reports/debtors')['total'], s['debt_total'])
dd = A('GET', '/api/reports/daily')['rows']; T('المبيعات اليومية = الملخص', (sum(z['sales'] for z in dd), sum(z['invoices'] for z in dd)), (s['sales'], s['invoices']))
st = A('GET', f'/api/products/{p}/stats'); print('  stats', {k: st.get(k) for k in ('sold_qty', 'sold_pieces', 'total_revenue')} if 'sold_qty' in st else list(st)[:12])
rb = A('POST', '/api/inventory/rebuild'); T('إعادة حساب المخزون تطابق', (rb['before']['c'], rb['before']['l']), (rb['after']['c'], rb['after']['l']))
# 10) الصلاحيات
roles = {x['name']: x['id'] for x in A('GET', '/api/users')['roles']}
for uname, rn in (('seller', 'مبيعات'), ('store', 'مخزن وتجهيز'), ('acc', 'محاسب')):
    A('POST', '/api/users', {'full_name': rn, 'username': uname, 'password': '1234', 'role': 'staff', 'role_id': roles[rn], 'perms': []})
S = U(); S('POST', '/api/auth/login', {'username': 'seller', 'password': '1234'})
T('البائع يبيع', S('POST', '/api/pos/invoice', {'customer': {'id': W}, 'payment_type': 'CASH', 'rows': [R(p, 'piece', 1, 4500)]}, err=True)[0], 200)
T('البائع لا يرى الكلفة', 'cost_iqd' in S('GET', '/api/pos/products')['rows'][0] and S('GET', '/api/pos/products')['rows'][0]['cost_iqd'] is not None, False)
T('البائع بلا مالية/مشتريات/تقارير/إلغاء', [S('GET', u, err=True)[0] for u in ('/api/finance/movements', '/api/purchases', '/api/reports/summary')] + [S('POST', f'/api/pos/invoices/{ct}/cancel', {}, err=True)[0]], [403] * 4)
K = U(); K('POST', '/api/auth/login', {'username': 'store', 'password': '1234'})
T('المخزني: مخزون واستلام نعم، بيع لا', [K('GET', u, err=True)[0] for u in ('/api/inventory/balance', '/api/inventory/receipts/pending', '/api/shop/counters', '/api/pos/products')], [200, 200, 200, 403])
C = U(); C('POST', '/api/auth/login', {'username': 'acc', 'password': '1234'})
T('المحاسب', [C('GET', u, err=True)[0] for u in ('/api/finance/movements', '/api/purchases', '/api/reports/summary', '/api/reports/debtors', '/api/commitments', '/api/pos/products')], [200, 200, 200, 200, 200, 403])
N = U(); T('بلا دخول', N('GET', '/api/pos/products', err=True)[0], 401)
T('الزبون النقدي ثابت', A('PUT', f'/api/customers/{W}', {'name': 'x'}, err=True)[0], 400)
cc = next(x for x in A('GET', '/api/pos/customers')['rows'] if x['id'] == c); iv = [x for x in carts(c)['invoices'] if not x['cancelled']][0]
T('آخر قائمة على بطاقة الزبون = أحدث فواتيره', (cc['last_invoice_at'], cc['last_invoice_total'], cc['last_invoice_currency']), (iv['created_at'], iv['total'], 'IQD'))
T('تعديل جزئي للزبون لا يمسح بياناته', (A('PUT', f'/api/customers/{c}', {'notes': 'م'}), A('GET', f'/api/customers/{c}')['customer'])[1]['city'], 'العشار')
T('مسارات الطلبيات محذوفة', [A('GET', u, err=True)[0] for u in ('/api/orders', '/api/settlements', '/api/carriers/provinces', '/api/orders/counters')], [404] * 4)
print(f'\nنجح {ok} · فشل {bad}')
