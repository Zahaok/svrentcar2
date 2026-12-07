import re

path = 'src/pages/ReportsPage.tsx'
src = open(path).read()

def find_hint(i):
    """i points at '<FieldHint'. Returns (expr_start, expr_end, close_idx) where
    expr is src[expr_start:expr_end] — the full text attribute value
    ('"{...}"' string-literal-JSX or '{<>...</>}' JSX), close_idx points at '/>'."""
    j = src.index('text=', i) + len('text=')
    if src[j] == '"':
        # form: text="{JSX inside a string}" — broken rendering, extract inner JSX
        k = src.index('"', j + 1)
        expr = src[j+1:k]  # already starts with '{' and ends with '}'
        end = src.index('/>', k)
        return j, k + 1, end, expr
    assert src[j] == '{', src[i:i+60]
    depth = 0
    k = j
    while True:
        c = src[k]
        if c == '{': depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0: break
        k += 1
    end = src.index('/>', k)
    return j, k + 1, end, src[j:k+1]

# ── Collect field-level hints (those placed after an <input>, i.e. label precedes input on same div)
hints = []  # (label_start, label_end, hint_attr_start, hint_close, expr)
for m in re.finditer(r'<FieldHint\b', src):
    i = m.start()
    attr_s, attr_e, end, expr = find_hint(i)
    if expr.startswith('{<>'):
        continue  # block-level JSX hint — leave as-is
    # find the preceding <label ...> ... </label> before this hint
    lab_start = src.rindex('<label', 0, i)
    lab_close = src.index('</label>', lab_start)
    # sanity: there must be an <input between label and hint
    assert '<input' in src[lab_close:i], expr[:60]
    hints.append((lab_start, lab_close + len('</label>'), attr_s, end, expr))

# Assign variable names
seen = {}
names = []
idx = 1
for h in hints:
    e = h[4]
    if e not in seen:
        seen[e] = f'hint{idx}'
        names.append((f'hint{idx}', e))
        idx += 1

# Rewrite labels from the end so positions stay valid
for lab_start, lab_end, attr_s, hint_close, expr in sorted(hints, key=lambda x: -x[0]):
    var = seen[expr]
    open_tag_end = src.index('>', lab_start) + 1
    inner_start = open_tag_end
    inner_end = src.index('</label>', lab_start)
    content = src[inner_start:inner_end]
    new_label = content + '{' + var + '} <FieldHint text={' + var + '} /></label>'
    src = src[:inner_start] + new_label + src[hint_close + 2:]

# Insert computed hint variables just before `return (` of the form component.
# Find the function containing the first moved hint (positions were collected pre-rewrite).
first_hint = min(h[2] for h in hints) if hints else 0
func_start = src.rindex('\nfunction ', 0, first_hint)
ret = src.index('\n  return (', func_start)
decls = '\n'.join(f'  const {n} = {e};' for n, e in names)
src = src[:ret] + '\n\n' + decls + src[ret:]

open(path, 'w').write(src)
print('OK, hints:', len(names))
