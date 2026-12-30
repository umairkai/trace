/**
 * Python tracing runtime executed inside Pyodide (Web Worker).
 *
 * Uses `sys.settrace()` to record line, call, return, and exception events,
 * tracks frame locals, module globals, heap containers/instances with stable
 * addresses, captures stdout/stderr per step, enforces step & wall-clock
 * limits (even against bare `except:` loops), and produces a layered
 * `FlowGraphBlueprint` compatible with React Flow.
 */
export const PYTHON_TRACER_SOURCE = String.raw`
import ast
import builtins
import copy
import inspect
import json
import sys
import time
import traceback
import warnings
from collections import deque

_IGNORED_NAMES = frozenset({
    "__name__",
    "__doc__",
    "__package__",
    "__loader__",
    "__spec__",
    "__annotations__",
    "__builtins__",
    "__cached__",
    "__file__",
    "__qualname__",
    "__module__",
    "__dict__",
    "__weakref__",
    "__firstlineno__",
    "__static_attributes__",
    "__trace_check__",
    "__warningregistry__",
    ".0",
})

_MAX_STR_LEN = 110
_MAX_REPR_DEPTH = 3
_MAX_COLLECTION_PREVIEW = 12
_MAX_HEAP_ENTRIES = 24
_MAX_HEAP_OBJECTS = 28
_MAX_FLOW_NODES = 96
_MAX_CONSOLE_ENTRIES = 2000


class _TraceAbort(BaseException):
    def __init__(self, error_type, message, line):
        super().__init__(message)
        self.error_type = error_type
        self.message = message
        self.line = line


def _truncate(text, limit=_MAX_STR_LEN):
    if len(text) <= limit:
        return text
    return text[: limit - 1] + "…"


def _read_frame_locals(frame):
    """Read frame locals defensively.

    On CPython 3.12, reading f_locals from a frame executing an inlined
    comprehension can emit a RuntimeWarning about unbound comprehension
    temporaries. The tracer suppresses that specific internal warning while
    user code runs so inspection never pollutes the user's console.
    """
    try:
        return frame.f_locals
    except BaseException:
        return {}


def _classify_type(value):
    if value is None:
        return "NoneType"
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int):
        return "int"
    if isinstance(value, float):
        return "float"
    if isinstance(value, str):
        return "str"
    if isinstance(value, list):
        return "list"
    if isinstance(value, dict):
        return "dict"
    if isinstance(value, tuple):
        return "tuple"
    if isinstance(value, set):
        return "set"
    if inspect.isfunction(value) or inspect.ismethod(value) or inspect.isbuiltin(value):
        return "function"
    return "object"


def _is_heap_candidate(value):
    if isinstance(value, (list, dict, tuple, set)):
        return True
    if value is None or isinstance(value, (bool, int, float, str, bytes)):
        return False
    if (
        inspect.isfunction(value)
        or inspect.ismethod(value)
        or inspect.isbuiltin(value)
        or inspect.ismodule(value)
        or inspect.isclass(value)
        or inspect.iscode(value)
        or inspect.isgenerator(value)
    ):
        return False
    return hasattr(value, "__dict__") or hasattr(value, "__slots__")


def _safe_repr(value, depth=0, seen=None):
    if seen is None:
        seen = set()
    try:
        if value is None:
            return "None"
        if isinstance(value, bool):
            return "True" if value else "False"
        if isinstance(value, (int, float)):
            text = repr(value)
            return _truncate(text, 48)
        if isinstance(value, str):
            return _truncate(repr(value), _MAX_STR_LEN)
        if inspect.isfunction(value):
            name = getattr(value, "__qualname__", getattr(value, "__name__", "fn"))
            return f"<fn {name}>"
        if inspect.ismethod(value):
            name = getattr(value, "__qualname__", getattr(value, "__name__", "method"))
            return f"<method {name}>"
        if inspect.isclass(value):
            return f"<class {value.__name__}>"
        if inspect.ismodule(value):
            return f"<module {value.__name__}>"

        obj_id = id(value)
        if obj_id in seen:
            if isinstance(value, list):
                return "[...]"
            if isinstance(value, dict):
                return "{...}"
            if isinstance(value, tuple):
                return "(...)"
            if isinstance(value, set):
                return "{...}"
            return f"<{type(value).__name__} ...>"

        if depth >= _MAX_REPR_DEPTH:
            if isinstance(value, list):
                return f"[<{len(value)} items>]"
            if isinstance(value, dict):
                return f"{{<{len(value)} keys>}}"
            if isinstance(value, tuple):
                return f"(<{len(value)} items>)"
            if isinstance(value, set):
                return f"{{<{len(value)} items>}}"
            return f"<{type(value).__name__}>"

        if isinstance(value, list):
            seen.add(obj_id)
            try:
                parts = [_safe_repr(item, depth + 1, seen) for item in value[:_MAX_COLLECTION_PREVIEW]]
                if len(value) > _MAX_COLLECTION_PREVIEW:
                    parts.append("…")
                return "[" + ", ".join(parts) + "]"
            finally:
                seen.discard(obj_id)

        if isinstance(value, tuple):
            seen.add(obj_id)
            try:
                parts = [_safe_repr(item, depth + 1, seen) for item in value[:_MAX_COLLECTION_PREVIEW]]
                if len(value) > _MAX_COLLECTION_PREVIEW:
                    parts.append("…")
                suffix = "," if len(value) == 1 else ""
                return "(" + ", ".join(parts) + suffix + ")"
            finally:
                seen.discard(obj_id)

        if isinstance(value, set):
            if not value:
                return "set()"
            seen.add(obj_id)
            try:
                items = list(value)[:_MAX_COLLECTION_PREVIEW]
                parts = [_safe_repr(item, depth + 1, seen) for item in items]
                if len(value) > _MAX_COLLECTION_PREVIEW:
                    parts.append("…")
                return "{" + ", ".join(parts) + "}"
            finally:
                seen.discard(obj_id)

        if isinstance(value, dict):
            seen.add(obj_id)
            try:
                items = list(value.items())[:_MAX_COLLECTION_PREVIEW]
                parts = [
                    f"{_safe_repr(k, depth + 1, seen)}: {_safe_repr(v, depth + 1, seen)}"
                    for k, v in items
                ]
                if len(value) > _MAX_COLLECTION_PREVIEW:
                    parts.append("…")
                return "{" + ", ".join(parts) + "}"
            finally:
                seen.discard(obj_id)

        if hasattr(value, "__dict__") and isinstance(value.__dict__, dict):
            cls_name = type(value).__name__
            seen.add(obj_id)
            try:
                public = [
                    (k, v)
                    for k, v in value.__dict__.items()
                    if not k.startswith("__")
                ][:4]
                if public:
                    attrs = " ".join(f"{k}={_safe_repr(v, depth + 1, seen)}" for k, v in public)
                    return _truncate(f"<{cls_name} {attrs}>", _MAX_STR_LEN)
            finally:
                seen.discard(obj_id)
            return f"<{cls_name}>"

        return _truncate(repr(value), _MAX_STR_LEN)
    except BaseException:
        return f"<{type(value).__name__}>"


def _observed_repr(value, depth=0, seen=None):
    """Side-effect-free formatter for runtime expression observations.

    Never calls user-defined __repr__ or iterates user subclasses; only exact
    built-in primitives/containers are expanded. This keeps expression capture
    from changing the behavior of the user's program.
    """
    try:
        if value is None:
            return "None"
        t = type(value)
        if t is bool:
            return "True" if value else "False"
        if t is int:
            return _truncate(repr(value), 48)
        if t is float:
            return _truncate(repr(value), 48)
        if t is str:
            return _truncate(repr(value), _MAX_STR_LEN)
        if t is bytes:
            return _truncate(repr(value), 48)
        if t in (list, tuple, set, dict):
            if seen is None:
                seen = set()
            oid = id(value)
            if oid in seen:
                if t is tuple:
                    return "(...)"
                if t is list:
                    return "[...]"
                return "{...}"
            if depth >= _MAX_REPR_DEPTH:
                if t is list:
                    return f"[<{len(value)} items>]"
                if t is tuple:
                    return f"(<{len(value)} items>)"
                if t is set:
                    return f"{{<{len(value)} items>}}"
                return f"{{<{len(value)} keys>}}"
            seen.add(oid)
            try:
                if t is list:
                    parts = [_observed_repr(v, depth + 1, seen) for v in value[:_MAX_COLLECTION_PREVIEW]]
                    if len(value) > _MAX_COLLECTION_PREVIEW:
                        parts.append("…")
                    return "[" + ", ".join(parts) + "]"
                if t is tuple:
                    parts = [_observed_repr(v, depth + 1, seen) for v in value[:_MAX_COLLECTION_PREVIEW]]
                    if len(value) > _MAX_COLLECTION_PREVIEW:
                        parts.append("…")
                    suffix = "," if len(value) == 1 else ""
                    return "(" + ", ".join(parts) + suffix + ")"
                if t is set:
                    if not value:
                        return "set()"
                    items = list(value)[:_MAX_COLLECTION_PREVIEW]
                    parts = [_observed_repr(v, depth + 1, seen) for v in items]
                    if len(value) > _MAX_COLLECTION_PREVIEW:
                        parts.append("…")
                    return "{" + ", ".join(parts) + "}"
                items = list(value.items())[:_MAX_COLLECTION_PREVIEW]
                parts = [
                    f"{_observed_repr(k, depth + 1, seen)}: {_observed_repr(v, depth + 1, seen)}"
                    for k, v in items
                ]
                if len(value) > _MAX_COLLECTION_PREVIEW:
                    parts.append("…")
                return "{" + ", ".join(parts) + "}"
            finally:
                seen.discard(oid)
        if t is range:
            return _truncate(repr(value), 48)
        if inspect.isfunction(value):
            name = getattr(value, "__qualname__", getattr(value, "__name__", "fn"))
            return f"<fn {name}>"
        if inspect.ismethod(value):
            name = getattr(value, "__qualname__", getattr(value, "__name__", "method"))
            return f"<method {name}>"
        if inspect.isbuiltin(value):
            name = getattr(value, "__name__", "builtin")
            return f"<builtin {name}>"
        if inspect.isclass(value):
            return f"<class {getattr(value, '__name__', 'type')}>"
        if inspect.ismodule(value):
            return f"<module {getattr(value, '__name__', 'module')}>"
        return f"<{t.__name__}>"
    except BaseException:
        return "<value>"


_BINOP_INFO = {
    ast.Add: ("+", "Addition", 11),
    ast.Sub: ("-", "Subtraction", 11),
    ast.Mult: ("*", "Multiplication", 12),
    ast.MatMult: ("@", "Matrix multiplication", 12),
    ast.Div: ("/", "Division", 12),
    ast.FloorDiv: ("//", "Floor division", 12),
    ast.Mod: ("%", "Modulo", 12),
    ast.Pow: ("**", "Exponentiation", 14),
    ast.LShift: ("<<", "Left shift", 10),
    ast.RShift: (">>", "Right shift", 10),
    ast.BitOr: ("|", "Bitwise OR", 7),
    ast.BitXor: ("^", "Bitwise XOR", 8),
    ast.BitAnd: ("&", "Bitwise AND", 9),
}

_UNARY_INFO = {
    ast.Not: ("not", "Logical NOT", 5),
    ast.USub: ("-", "Negation", 13),
    ast.UAdd: ("+", "Unary plus", 13),
    ast.Invert: ("~", "Bitwise NOT", 13),
}

_CMP_INFO = {
    ast.Lt: ("<", "Less than"),
    ast.LtE: ("<=", "Less than or equal"),
    ast.Gt: (">", "Greater than"),
    ast.GtE: (">=", "Greater than or equal"),
    ast.Eq: ("==", "Equality comparison"),
    ast.NotEq: ("!=", "Inequality comparison"),
    ast.In: ("in", "Membership test"),
    ast.NotIn: ("not in", "Membership test"),
    ast.Is: ("is", "Identity test"),
    ast.IsNot: ("is not", "Identity test"),
}


def _expr_text(source, node, limit=96):
    text = None
    try:
        text = ast.get_source_segment(source, node)
    except BaseException:
        text = None
    if not text:
        try:
            text = ast.unparse(node)
        except BaseException:
            text = "<expr>"
    text = str(text).strip().replace("\r\n", "\n").replace("\n", " ")
    return _truncate(text, limit)


def _contains_unsafe_expr(node):
    if node is None:
        return False
    for child in ast.walk(node):
        if isinstance(child, (ast.Yield, ast.YieldFrom, ast.Await)):
            return True
    return False


def _function_has_yield(node):
    stack = list(node.body)
    while stack:
        curr = stack.pop()
        if isinstance(curr, (ast.Yield, ast.YieldFrom)):
            return True
        if isinstance(curr, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            continue
        stack.extend(ast.iter_child_nodes(curr))
    return False


def _collect_target_names(node, out):
    if isinstance(node, ast.Name):
        out.append(node.id)
    elif isinstance(node, (ast.Tuple, ast.List)):
        for elt in node.elts:
            _collect_target_names(elt, out)
    elif isinstance(node, ast.Starred):
        _collect_target_names(node.value, out)


def _build_expression_metadata(source, tree):
    """Analyze original AST and attach stable _trace_id attributes to expressions.

    Returns (expr_meta, stmt_meta, line_stmt_ids). Does not execute user code.
    """
    expr_meta = {}
    stmt_meta = {}
    line_stmt_ids = {}
    expr_counter = [0]
    stmt_counter = [0]

    def add_expr_node(node, kind, role, operator, precedence, children, trackable=True, extra=None):
        node_id = f"e{expr_counter[0]}"
        expr_counter[0] += 1
        try:
            node._trace_id = node_id
        except BaseException:
            pass
        meta = {
            "id": node_id,
            "kind": kind,
            "role": role,
            "label": _expr_text(source, node),
            "line": int(getattr(node, "lineno", 1) or 1),
            "column": int(getattr(node, "col_offset", 0) or 0),
            "precedence": precedence,
            "children": [cid for cid in children if cid is not None],
            "trackable": bool(trackable),
        }
        if operator is not None:
            meta["operator"] = operator
        if extra:
            meta.update(extra)
        expr_meta[node_id] = meta
        return node_id

    def build_expr(node, can_track=True):
        if node is None:
            return None
        if isinstance(node, ast.Constant):
            return add_expr_node(node, "literal", "Literal", None, 17, [], can_track)
        if isinstance(node, ast.Name):
            return add_expr_node(node, "name", "Variable reference", None, 17, [], can_track)
        if isinstance(node, ast.BinOp):
            symbol, role, prec = _BINOP_INFO.get(type(node.op), ("?", "Binary operation", 11))
            children = [build_expr(node.left, can_track), build_expr(node.right, can_track)]
            return add_expr_node(node, "binary", role, symbol, prec, children, can_track)
        if isinstance(node, ast.UnaryOp):
            symbol, role, prec = _UNARY_INFO.get(type(node.op), ("?", "Unary operation", 13))
            children = [build_expr(node.operand, can_track)]
            return add_expr_node(node, "unary", role, symbol, prec, children, can_track)
        if isinstance(node, ast.BoolOp):
            is_and = isinstance(node.op, ast.And)
            symbol = "and" if is_and else "or"
            role = "Logical AND (short-circuit)" if is_and else "Logical OR (short-circuit)"
            children = [build_expr(value, can_track) for value in node.values]
            return add_expr_node(node, "boolop", role, symbol, 4 if is_and else 3, children, can_track)
        if isinstance(node, ast.Compare):
            info = [_CMP_INFO.get(type(op), ("?", "Comparison")) for op in node.ops]
            symbol = info[0][0] if len(info) == 1 else " ".join(item[0] for item in info)
            role = info[0][1] if len(info) == 1 else "Chained comparison"
            children = [build_expr(node.left, can_track)]
            children.extend(build_expr(comp, can_track) for comp in node.comparators)
            return add_expr_node(
                node,
                "compare",
                role,
                symbol,
                6,
                children,
                can_track,
                {"ops": [item[0] for item in info]},
            )
        if isinstance(node, ast.Call):
            children = [build_expr(node.func, can_track)]
            children.extend(build_expr(arg, can_track) for arg in node.args)
            children.extend(build_expr(kw.value, can_track) for kw in node.keywords)
            return add_expr_node(node, "call", "Function call", "()", 16, children, can_track)
        if isinstance(node, ast.Attribute):
            children = [build_expr(node.value, can_track)]
            return add_expr_node(node, "attribute", "Attribute access", ".", 16, children, can_track)
        if isinstance(node, ast.Subscript):
            children = [build_expr(node.value, can_track), build_expr(node.slice, can_track)]
            return add_expr_node(node, "subscript", "Indexing", "[]", 16, children, can_track)
        if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
            if isinstance(node, ast.List):
                role = "List literal"
                operator = "list"
            elif isinstance(node, ast.Tuple):
                role = "Tuple literal"
                operator = "tuple"
            else:
                role = "Set literal"
                operator = "set"
            children = [build_expr(elt, can_track) for elt in node.elts]
            return add_expr_node(node, "container", role, operator, 17, children, can_track)
        if isinstance(node, ast.Dict):
            children = []
            for key, val in zip(node.keys, node.values):
                if key is not None:
                    children.append(build_expr(key, can_track))
                children.append(build_expr(val, can_track))
            return add_expr_node(node, "container", "Dictionary literal", "dict", 17, children, can_track)
        if isinstance(node, ast.IfExp):
            children = [
                build_expr(node.test, can_track),
                build_expr(node.body, can_track),
                build_expr(node.orelse, can_track),
            ]
            return add_expr_node(node, "conditional", "Conditional expression", "if-else", 2, children, can_track)
        if isinstance(node, ast.Lambda):
            children = [build_expr(node.body, False)]
            return add_expr_node(node, "other", "Lambda function", "lambda", 1, children, can_track)
        if isinstance(node, (ast.ListComp, ast.SetComp, ast.GeneratorExp, ast.DictComp)):
            children = []
            if isinstance(node, ast.DictComp):
                children.append(build_expr(node.key, False))
                children.append(build_expr(node.value, False))
            else:
                children.append(build_expr(node.elt, False))
            for gen in node.generators:
                children.append(build_expr(gen.iter, False))
                for cond in gen.ifs:
                    children.append(build_expr(cond, False))
            role_map = {
                ast.ListComp: ("List comprehension", "listcomp"),
                ast.SetComp: ("Set comprehension", "setcomp"),
                ast.GeneratorExp: ("Generator expression", "genexpr"),
                ast.DictComp: ("Dictionary comprehension", "dictcomp"),
            }
            role, operator = role_map.get(type(node), ("Comprehension", "comprehension"))
            return add_expr_node(node, "other", role, operator, 17, children, can_track)
        if isinstance(node, ast.JoinedStr):
            children = []
            for value in node.values:
                if isinstance(value, ast.FormattedValue):
                    children.append(build_expr(value.value, can_track))
            return add_expr_node(node, "other", "f-string", "f-string", 17, children, can_track)
        if isinstance(node, ast.NamedExpr):
            children = [build_expr(node.value, can_track)]
            return add_expr_node(node, "other", "Assignment expression", ":=", 1, children, can_track)
        if isinstance(node, ast.Starred):
            children = [build_expr(node.value, can_track)]
            return add_expr_node(node, "other", "Unpacking", "*", 13, children, False)
        if isinstance(node, ast.Slice):
            children = [
                build_expr(node.lower, can_track) if node.lower is not None else None,
                build_expr(node.upper, can_track) if node.upper is not None else None,
                build_expr(node.step, can_track) if node.step is not None else None,
            ]
            return add_expr_node(node, "other", "Slice", ":", 17, children, False)
        if isinstance(node, (ast.Yield, ast.YieldFrom, ast.Await)):
            children = [build_expr(node.value, False)] if getattr(node, "value", None) is not None else []
            return add_expr_node(
                node, "other", type(node).__name__, None, 15, children, False
            )
        return add_expr_node(node, "other", type(node).__name__, None, 17, [], False)

    def register_stmt(node, kind, root_id, trackable, target_names=None, target_display=None, target_kind=None, aug_operator=None, line_span=None):
        stmt_id = f"s{stmt_counter[0]}"
        stmt_counter[0] += 1
        line_no = int(getattr(node, "lineno", 1) or 1)
        end_line = int(getattr(node, "end_lineno", line_no) or line_no)
        meta = {
            "id": stmt_id,
            "line": line_no,
            "endLine": end_line,
            "kind": kind,
            "source": _expr_text(source, node, 120),
            "rootId": root_id,
            "targetNames": list(target_names or []),
            "targetDisplay": target_display,
            "targetKind": target_kind,
            "augOperator": aug_operator,
            "trackable": bool(trackable),
        }
        stmt_meta[stmt_id] = meta
        lines = line_span if line_span is not None else [line_no]
        for ln in lines:
            bucket = line_stmt_ids.setdefault(int(ln), [])
            if stmt_id not in bucket:
                bucket.append(stmt_id)

    def collect_body(body, skip_docstring=False, allow_track=True):
        if not body:
            return
        start = 0
        if (
            skip_docstring
            and body
            and isinstance(body[0], ast.Expr)
            and isinstance(body[0].value, ast.Constant)
            and isinstance(body[0].value.value, str)
        ):
            start = 1
        for st in body[start:]:
            collect_statement(st, allow_track)

    def collect_statement(stmt, allow_track):
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if isinstance(stmt, ast.AsyncFunctionDef):
                collect_body(stmt.body, skip_docstring=True, allow_track=False)
            else:
                has_yield = _function_has_yield(stmt)
                collect_body(stmt.body, skip_docstring=True, allow_track=(allow_track and not has_yield))
            return
        if isinstance(stmt, ast.ClassDef):
            collect_body(stmt.body, skip_docstring=True, allow_track=allow_track)
            return
        if isinstance(stmt, ast.Assign):
            expr_node = stmt.value
            root_id = build_expr(expr_node, allow_track)
            if root_id is None:
                return
            names = []
            for target in stmt.targets:
                _collect_target_names(target, names)
            if all(isinstance(target, ast.Name) for target in stmt.targets):
                target_kind = "name"
            elif all(isinstance(target, (ast.Tuple, ast.List)) for target in stmt.targets):
                target_kind = "destructure"
            elif len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Attribute):
                target_kind = "attribute"
            elif len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Subscript):
                target_kind = "subscript"
            else:
                target_kind = "other"
            display = " = ".join(_expr_text(source, target, 40) for target in stmt.targets)
            trackable = bool(allow_track and not _contains_unsafe_expr(expr_node))
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            end_line = int(getattr(stmt, "end_lineno", line_no) or line_no)
            register_stmt(
                stmt,
                "assignment",
                root_id,
                trackable,
                target_names=names,
                target_display=display,
                target_kind=target_kind,
                line_span=list(range(line_no, max(line_no, end_line) + 1)),
            )
            return
        if isinstance(stmt, ast.AnnAssign):
            if stmt.value is None:
                return
            root_id = build_expr(stmt.value, allow_track)
            if root_id is None:
                return
            names = []
            _collect_target_names(stmt.target, names)
            if isinstance(stmt.target, ast.Name):
                target_kind = "name"
            elif isinstance(stmt.target, ast.Attribute):
                target_kind = "attribute"
            elif isinstance(stmt.target, ast.Subscript):
                target_kind = "subscript"
            else:
                target_kind = "other"
            display = _expr_text(source, stmt.target, 48)
            trackable = bool(allow_track and not _contains_unsafe_expr(stmt.value))
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            end_line = int(getattr(stmt, "end_lineno", line_no) or line_no)
            register_stmt(
                stmt,
                "ann_assignment",
                root_id,
                trackable,
                target_names=names,
                target_display=display,
                target_kind=target_kind,
                line_span=list(range(line_no, max(line_no, end_line) + 1)),
            )
            return
        if isinstance(stmt, ast.AugAssign):
            root_id = build_expr(stmt.value, allow_track)
            if root_id is None:
                return
            names = []
            _collect_target_names(stmt.target, names)
            if isinstance(stmt.target, ast.Name):
                target_kind = "name"
            elif isinstance(stmt.target, ast.Attribute):
                target_kind = "attribute"
            elif isinstance(stmt.target, ast.Subscript):
                target_kind = "subscript"
            else:
                target_kind = "other"
            display = _expr_text(source, stmt.target, 48)
            aug_symbol = _BINOP_INFO.get(type(stmt.op), ("?", "", 11))[0]
            trackable = bool(allow_track and not _contains_unsafe_expr(stmt.value))
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            end_line = int(getattr(stmt, "end_lineno", line_no) or line_no)
            register_stmt(
                stmt,
                "aug_assignment",
                root_id,
                trackable,
                target_names=names,
                target_display=display,
                target_kind=target_kind,
                aug_operator=aug_symbol,
                line_span=list(range(line_no, max(line_no, end_line) + 1)),
            )
            return
        if isinstance(stmt, ast.Expr):
            expr_node = stmt.value
            root_id = build_expr(expr_node, allow_track)
            if root_id is None:
                return
            trackable = bool(allow_track and not _contains_unsafe_expr(expr_node))
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            end_line = int(getattr(stmt, "end_lineno", line_no) or line_no)
            register_stmt(
                stmt,
                "expression",
                root_id,
                trackable,
                line_span=list(range(line_no, max(line_no, end_line) + 1)),
            )
            return
        if isinstance(stmt, ast.Return):
            if stmt.value is None:
                return
            root_id = build_expr(stmt.value, allow_track)
            if root_id is None:
                return
            trackable = bool(allow_track and not _contains_unsafe_expr(stmt.value))
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            end_line = int(getattr(stmt, "end_lineno", line_no) or line_no)
            register_stmt(
                stmt,
                "return",
                root_id,
                trackable,
                line_span=list(range(line_no, max(line_no, end_line) + 1)),
            )
            return
        if isinstance(stmt, ast.If):
            root_id = build_expr(stmt.test, allow_track)
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            if root_id is not None:
                register_stmt(
                    stmt,
                    "if_condition",
                    root_id,
                    bool(allow_track and not _contains_unsafe_expr(stmt.test)),
                    line_span=[line_no],
                )
            collect_body(stmt.body, allow_track=allow_track)
            collect_body(stmt.orelse, allow_track=allow_track)
            return
        if isinstance(stmt, ast.While):
            root_id = build_expr(stmt.test, allow_track)
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            if root_id is not None:
                register_stmt(
                    stmt,
                    "while_condition",
                    root_id,
                    bool(allow_track and not _contains_unsafe_expr(stmt.test)),
                    line_span=[line_no],
                )
            collect_body(stmt.body, allow_track=allow_track)
            collect_body(stmt.orelse, allow_track=allow_track)
            return
        if isinstance(stmt, ast.For):
            root_id = build_expr(stmt.iter, allow_track)
            line_no = int(getattr(stmt, "lineno", 1) or 1)
            if root_id is not None:
                register_stmt(
                    stmt,
                    "for_iterable",
                    root_id,
                    bool(allow_track and not _contains_unsafe_expr(stmt.iter)),
                    line_span=[line_no],
                )
            collect_body(stmt.body, allow_track=allow_track)
            collect_body(stmt.orelse, allow_track=allow_track)
            return
        if isinstance(stmt, ast.AsyncFor):
            collect_body(stmt.body, allow_track=False)
            collect_body(stmt.orelse, allow_track=False)
            return
        if isinstance(stmt, ast.Assert):
            root_id = build_expr(stmt.test, allow_track)
            if root_id is not None:
                line_no = int(getattr(stmt, "lineno", 1) or 1)
                register_stmt(
                    stmt,
                    "assert",
                    root_id,
                    bool(allow_track and not _contains_unsafe_expr(stmt.test)),
                    line_span=[line_no],
                )
            return
        if isinstance(stmt, ast.Raise):
            if stmt.exc is None:
                return
            root_id = build_expr(stmt.exc, allow_track)
            if root_id is not None:
                line_no = int(getattr(stmt, "lineno", 1) or 1)
                register_stmt(
                    stmt,
                    "raise",
                    root_id,
                    bool(allow_track and not _contains_unsafe_expr(stmt.exc)),
                    line_span=[line_no],
                )
            return
        if isinstance(stmt, (ast.Try,)) or type(stmt).__name__ == "TryStar":
            collect_body(stmt.body, allow_track=allow_track)
            for handler in stmt.handlers:
                collect_body(handler.body, allow_track=allow_track)
            collect_body(stmt.orelse, allow_track=allow_track)
            collect_body(stmt.finalbody, allow_track=allow_track)
            return
        if isinstance(stmt, ast.With):
            collect_body(stmt.body, allow_track=allow_track)
            return
        if isinstance(stmt, ast.AsyncWith):
            collect_body(stmt.body, allow_track=False)
            return
        if hasattr(ast, "Match") and isinstance(stmt, ast.Match):
            for case in stmt.cases:
                collect_body(case.body, allow_track=allow_track)
            return

    collect_body(tree.body, skip_docstring=True, allow_track=True)
    return expr_meta, stmt_meta, line_stmt_ids


class _ExpressionInstrumenter(ast.NodeTransformer):
    """Rewrites expressions to observe intermediate values exactly once.

    Each instrumented subexpression is wrapped in a side-effect-free recorder
    call that returns the original value unchanged. Boolean operators are
    rewritten with conditional expressions and hidden temporaries so short-
    circuit evaluation order is preserved.
    """

    def __init__(self, expr_meta):
        self.expr_meta = expr_meta
        self.tmp_counter = 0

    def _record(self, node, original):
        tid = getattr(original, "_trace_id", None)
        if tid is None:
            return node
        call = ast.Call(
            func=ast.Name(id="__trace_expr_record__", ctx=ast.Load()),
            args=[ast.Constant(value=tid), node],
            keywords=[],
        )
        ast.copy_location(call, original)
        return call

    def transform_expr(self, node):
        if node is None:
            return None
        if isinstance(node, ast.Starred):
            new = ast.Starred(value=self.transform_expr(node.value), ctx=node.ctx)
            ast.copy_location(new, node)
            return new
        if isinstance(node, ast.Slice):
            new = ast.Slice(
                lower=self.transform_expr(node.lower) if node.lower is not None else None,
                upper=self.transform_expr(node.upper) if node.upper is not None else None,
                step=self.transform_expr(node.step) if node.step is not None else None,
            )
            ast.copy_location(new, node)
            return new
        tid = getattr(node, "_trace_id", None)
        meta = self.expr_meta.get(tid) if tid is not None else None
        if meta is None or not meta.get("trackable", False):
            return node
        if isinstance(node, (ast.Constant, ast.Name)):
            return self._record(node, node)
        if isinstance(node, ast.BinOp):
            new = ast.BinOp(
                left=self.transform_expr(node.left),
                op=node.op,
                right=self.transform_expr(node.right),
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.UnaryOp):
            new = ast.UnaryOp(op=node.op, operand=self.transform_expr(node.operand))
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.BoolOp):
            values = [self.transform_expr(value) for value in node.values]
            is_or = isinstance(node.op, ast.Or)
            result_expr = values[-1]
            for idx in range(len(values) - 2, -1, -1):
                self.tmp_counter += 1
                tmp_name = f"__trace_expr_tmp_{self.tmp_counter}"
                load = ast.Name(id=tmp_name, ctx=ast.Load())
                store = ast.Name(id=tmp_name, ctx=ast.Store())
                assign_expr = ast.NamedExpr(target=store, value=values[idx])
                ast.copy_location(assign_expr, node.values[idx])
                ast.copy_location(load, node.values[idx])
                if is_or:
                    test = assign_expr
                else:
                    test = ast.UnaryOp(op=ast.Not(), operand=assign_expr)
                    ast.copy_location(test, node.values[idx])
                branch = ast.IfExp(test=test, body=load, orelse=result_expr)
                ast.copy_location(branch, node.values[idx])
                result_expr = branch
            return self._record(result_expr, node)
        if isinstance(node, ast.Compare):
            new = ast.Compare(
                left=self.transform_expr(node.left),
                ops=node.ops,
                comparators=[self.transform_expr(comp) for comp in node.comparators],
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.Call):
            new_keywords = []
            for kw in node.keywords:
                new_kw = ast.keyword(arg=kw.arg, value=self.transform_expr(kw.value))
                try:
                    ast.copy_location(new_kw, kw)
                except BaseException:
                    pass
                new_keywords.append(new_kw)
            new = ast.Call(
                func=self.transform_expr(node.func),
                args=[self.transform_expr(arg) for arg in node.args],
                keywords=new_keywords,
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.Attribute):
            new = ast.Attribute(
                value=self.transform_expr(node.value),
                attr=node.attr,
                ctx=node.ctx,
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.Subscript):
            new = ast.Subscript(
                value=self.transform_expr(node.value),
                slice=self.transform_expr(node.slice),
                ctx=node.ctx,
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.Set):
            new = ast.Set(elts=[self.transform_expr(elt) for elt in node.elts])
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, (ast.List, ast.Tuple)):
            new = type(node)(
                elts=[self.transform_expr(elt) for elt in node.elts],
                ctx=node.ctx,
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.Dict):
            new = ast.Dict(
                keys=[self.transform_expr(k) if k is not None else None for k in node.keys],
                values=[self.transform_expr(v) for v in node.values],
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.IfExp):
            new = ast.IfExp(
                test=self.transform_expr(node.test),
                body=self.transform_expr(node.body),
                orelse=self.transform_expr(node.orelse),
            )
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.JoinedStr):
            new_values = []
            for value in node.values:
                if isinstance(value, ast.FormattedValue):
                    new_value = ast.FormattedValue(
                        value=self.transform_expr(value.value),
                        conversion=value.conversion,
                        format_spec=value.format_spec,
                    )
                    ast.copy_location(new_value, value)
                    new_values.append(new_value)
                else:
                    new_values.append(value)
            new = ast.JoinedStr(values=new_values)
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, ast.NamedExpr):
            new = ast.NamedExpr(target=node.target, value=self.transform_expr(node.value))
            ast.copy_location(new, node)
            return self._record(new, node)
        if isinstance(node, (ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            return self._record(node, node)
        return node

    def _safe_transform_value(self, value):
        if value is None:
            return None
        if _contains_unsafe_expr(value):
            return value
        return self.transform_expr(value)

    def _visit_stmt_list(self, body):
        if not body:
            return body
        return [self.visit(st) for st in body]

    def visit_Assign(self, node):
        node.value = self._safe_transform_value(node.value)
        return node

    def visit_AnnAssign(self, node):
        if node.value is not None:
            node.value = self._safe_transform_value(node.value)
        return node

    def visit_AugAssign(self, node):
        node.value = self._safe_transform_value(node.value)
        return node

    def visit_Expr(self, node):
        node.value = self._safe_transform_value(node.value)
        return node

    def visit_Return(self, node):
        if node.value is not None:
            node.value = self._safe_transform_value(node.value)
        return node

    def visit_If(self, node):
        node.test = self._safe_transform_value(node.test)
        node.body = self._visit_stmt_list(node.body)
        node.orelse = self._visit_stmt_list(node.orelse)
        return node

    def visit_While(self, node):
        node.test = self._safe_transform_value(node.test)
        node.body = self._visit_stmt_list(node.body)
        node.orelse = self._visit_stmt_list(node.orelse)
        return node

    def visit_For(self, node):
        node.iter = self._safe_transform_value(node.iter)
        node.body = self._visit_stmt_list(node.body)
        node.orelse = self._visit_stmt_list(node.orelse)
        return node

    def visit_AsyncFor(self, node):
        return node

    def visit_Assert(self, node):
        node.test = self._safe_transform_value(node.test)
        return node

    def visit_Raise(self, node):
        if node.exc is not None:
            node.exc = self._safe_transform_value(node.exc)
        return node

    def visit_FunctionDef(self, node):
        if _function_has_yield(node):
            return node
        node.body = self._visit_stmt_list(node.body)
        return node

    def visit_AsyncFunctionDef(self, node):
        return node

    def visit_ClassDef(self, node):
        node.body = self._visit_stmt_list(node.body)
        return node

    def _visit_try(self, node):
        node.body = self._visit_stmt_list(node.body)
        for handler in node.handlers:
            handler.body = self._visit_stmt_list(handler.body)
        node.orelse = self._visit_stmt_list(node.orelse)
        node.finalbody = self._visit_stmt_list(node.finalbody)
        return node

    def visit_Try(self, node):
        return self._visit_try(node)

    def visit_TryStar(self, node):
        return self._visit_try(node)

    def visit_With(self, node):
        node.body = self._visit_stmt_list(node.body)
        return node

    def visit_AsyncWith(self, node):
        return node

    def visit_Match(self, node):
        for case in node.cases:
            case.body = self._visit_stmt_list(case.body)
        return node


def _render_expr_operand(expr_meta, records, node_id):
    rec = records.get(node_id)
    if rec is not None:
        return rec["value"]
    meta = expr_meta.get(node_id)
    return meta["label"] if meta is not None else "?"


def _render_expr_with_values(expr_meta, records, node_id):
    meta = expr_meta.get(node_id)
    if meta is None:
        return "?"
    kind = meta["kind"]
    children = meta.get("children", [])
    if kind == "binary" and len(children) == 2:
        return (
            f"{_render_expr_operand(expr_meta, records, children[0])} "
            f"{meta.get('operator', '?')} "
            f"{_render_expr_operand(expr_meta, records, children[1])}"
        )
    if kind == "unary" and len(children) == 1:
        op = meta.get("operator", "?")
        operand = _render_expr_operand(expr_meta, records, children[0])
        if op == "not":
            return f"not {operand}"
        return f"{op}{operand}"
    if kind == "compare" and children:
        ops = meta.get("ops") or [meta.get("operator", "?")]
        parts = [_render_expr_operand(expr_meta, records, children[0])]
        for idx, op in enumerate(ops):
            if idx + 1 < len(children):
                parts.append(op)
                parts.append(_render_expr_operand(expr_meta, records, children[idx + 1]))
        return " ".join(parts)
    if kind == "boolop":
        op = meta.get("operator", "?")
        return f" {op} ".join(
            _render_expr_operand(expr_meta, records, cid) for cid in children
        )
    return meta["label"]


def _build_expression_breakdown(
    stmt, expr_meta, records, frame_locals, pre_locals, error_msg, breakdown_id
):
    root_id = stmt.get("rootId")
    if root_id is None or root_id not in expr_meta:
        return None
    short_circuit_flag = [False]
    has_missing_capture = [False]

    def build_node(node_id, skip_reason=None):
        meta = expr_meta.get(node_id)
        if meta is None:
            return None
        rec = records.get(node_id)
        skip = skip_reason
        if rec is None and skip is None:
            if not meta.get("trackable", False):
                skip = "untracked"
            elif error_msg:
                skip = "error"
            else:
                skip = "not_evaluated"
        if rec is not None:
            state = "evaluated"
            origin = "runtime"
        elif skip == "short_circuit":
            state = "short-circuited"
            origin = "explanatory"
            short_circuit_flag[0] = True
        else:
            state = "not-captured"
            origin = "explanatory"
            if skip in ("not_evaluated", "error") and meta.get("trackable", False):
                has_missing_capture[0] = True

        kind = meta["kind"]
        children_ids = meta.get("children", [])
        child_skips = [None] * len(children_ids)
        if rec is not None:
            if kind == "boolop":
                for idx, cid in enumerate(children_ids):
                    if records.get(cid) is None:
                        child_meta = expr_meta.get(cid)
                        if child_meta is not None and child_meta.get("trackable", False):
                            child_skips[idx] = "short_circuit"
                        else:
                            child_skips[idx] = None
            elif kind == "compare":
                for idx, cid in enumerate(children_ids):
                    if records.get(cid) is None and expr_meta.get(cid, {}).get("trackable", False):
                        child_skips[idx] = "short_circuit"
            elif kind == "conditional" and len(children_ids) == 3:
                for idx, cid in enumerate(children_ids):
                    if records.get(cid) is not None:
                        child_skips[idx] = None
                    elif idx == 0:
                        child_skips[idx] = "not_evaluated"
                    else:
                        child_skips[idx] = "branch"
        else:
            if skip == "untracked":
                child_skips = [None] * len(children_ids)
            else:
                child_skips = [skip] * len(children_ids)

        child_nodes = []
        for idx, cid in enumerate(children_ids):
            child_node = build_node(cid, child_skips[idx])
            if child_node is not None:
                child_nodes.append(child_node)

        note = None
        if rec is None:
            if skip == "short_circuit":
                note = "Not evaluated — short-circuit evaluation skipped this operand."
            elif skip == "branch":
                note = "Not evaluated — this branch was not selected."
            elif skip == "untracked":
                note = "AST-only — inner expression was not instrumented."
            elif skip == "error":
                note = "Not evaluated — evaluation stopped on an error."
            else:
                note = "Not evaluated in this captured step."

        payload = {
            "id": node_id,
            "kind": kind,
            "label": meta["label"],
            "role": meta["role"],
            "precedence": meta["precedence"],
            "line": meta["line"],
            "column": meta["column"],
            "state": state,
            "valueOrigin": origin,
            "children": child_nodes,
        }
        if "operator" in meta:
            payload["operator"] = meta["operator"]
        if rec is not None:
            payload["value"] = rec["value"]
            payload["valueType"] = rec["type"]
            payload["evaluationOrder"] = rec["order"]
        if note is not None:
            payload["note"] = note
        return payload

    root_node = build_node(root_id)
    if root_node is None:
        return None

    steps = []
    root_record = records.get(root_id)
    sorted_records = sorted(records.values(), key=lambda item: item.get("order", 0))
    for rec in sorted_records:
        node_id = rec.get("nodeId")
        meta = expr_meta.get(node_id)
        if meta is None:
            continue
        kind = meta["kind"]
        if kind == "literal":
            continue
        order = rec.get("order", 0)
        if kind == "name":
            steps.append(
                {
                    "id": f"{breakdown_id}-step-{len(steps)}",
                    "nodeId": node_id,
                    "kind": "variable",
                    "title": "Variable reference",
                    "expression": meta["label"],
                    "result": rec["value"],
                    "resultType": rec["type"],
                    "origin": "runtime",
                    "order": order,
                }
            )
            continue
        step = {
            "id": f"{breakdown_id}-step-{len(steps)}",
            "nodeId": node_id,
            "kind": "call" if kind == "call" else "operator",
            "title": meta["role"],
            "expression": _render_expr_with_values(expr_meta, records, node_id),
            "result": rec["value"],
            "resultType": rec["type"],
            "origin": "runtime",
            "order": order,
        }
        steps.append(step)
        if kind == "boolop":
            missing = [cid for cid in meta.get("children", []) if records.get(cid) is None]
            if missing:
                missing_labels = [
                    expr_meta.get(cid, {}).get("label", "?") for cid in missing
                ]
                steps.append(
                    {
                        "id": f"{breakdown_id}-step-{len(steps)}",
                        "nodeId": node_id,
                        "kind": "short-circuit",
                        "title": "Short-circuit",
                        "expression": ", ".join(missing_labels),
                        "origin": "explanatory",
                        "order": float(order) + 0.5,
                        "note": (
                            f'Not evaluated: "{meta.get("operator", "and")}" '
                            "short-circuited once the result was determined."
                        ),
                    }
                )

    stmt_kind = stmt.get("kind")
    if stmt_kind in ("assignment", "ann_assignment", "aug_assignment"):
        target_names = stmt.get("targetNames") or []
        target_display = stmt.get("targetDisplay") or ""
        target_kind = stmt.get("targetKind") or "other"
        max_order = max((rec.get("order", 0) for rec in records.values()), default=-1)
        step_order = float(max_order) + 1.0
        step = None
        if error_msg and root_record is None:
            step = {
                "id": f"{breakdown_id}-step-{len(steps)}",
                "nodeId": root_id,
                "kind": "assignment",
                "title": (
                    "Augmented assignment"
                    if stmt_kind == "aug_assignment"
                    else "Assignment"
                ),
                "expression": target_display or stmt.get("source", ""),
                "origin": "explanatory",
                "order": step_order,
                "note": f"Not completed: {error_msg}",
            }
        else:
            observed_val = None
            observed_type = None
            observed_ok = False
            if not error_msg and target_names and isinstance(frame_locals, dict):
                if target_kind in ("name", "destructure"):
                    vals = []
                    for name in target_names:
                        if name in frame_locals:
                            raw = frame_locals[name]
                            vals.append((name, _observed_repr(raw), _classify_type(raw)))
                    if target_kind == "name" and vals:
                        observed_val = vals[-1][1]
                        observed_type = vals[-1][2]
                        observed_ok = True
                    elif target_kind == "destructure" and root_record is not None:
                        observed_val = root_record["value"]
                        observed_type = root_record["type"]
                        observed_ok = True
                    elif target_kind == "destructure" and vals:
                        observed_val = ", ".join(item[1] for item in vals)
                        observed_type = "tuple"
                        observed_ok = True
            if not observed_ok and root_record is not None:
                observed_val = root_record["value"]
                observed_type = root_record["type"]
                observed_ok = True
            if observed_ok:
                note = None
                if stmt_kind == "aug_assignment":
                    aug_op = stmt.get("augOperator") or "?"
                    old_val = None
                    if pre_locals and target_names:
                        first = target_names[0]
                        if first in pre_locals:
                            old_val = pre_locals[first]
                    if old_val is not None:
                        note = f"Applied {aug_op}= to the previous value {old_val}."
                    else:
                        note = f"Applied {aug_op}= using the current binding."
                step = {
                    "id": f"{breakdown_id}-step-{len(steps)}",
                    "nodeId": root_id,
                    "kind": "assignment",
                    "title": (
                        "Augmented assignment"
                        if stmt_kind == "aug_assignment"
                        else "Assignment"
                    ),
                    "expression": target_display or stmt.get("source", ""),
                    "result": observed_val,
                    "resultType": observed_type,
                    "origin": "runtime",
                    "order": step_order,
                }
                if note is not None:
                    step["note"] = note
            else:
                step = {
                    "id": f"{breakdown_id}-step-{len(steps)}",
                    "nodeId": root_id,
                    "kind": "assignment",
                    "title": (
                        "Augmented assignment"
                        if stmt_kind == "aug_assignment"
                        else "Assignment"
                    ),
                    "expression": target_display or stmt.get("source", ""),
                    "origin": "explanatory",
                    "order": step_order,
                    "note": "Assignment result was not captured in this step.",
                }
        if step is not None:
            steps.append(step)

    steps.sort(key=lambda item: item.get("order", 0))

    precision = "observed"
    if not records:
        precision = "explanatory"
    elif error_msg or root_node.get("state") != "evaluated" or has_missing_capture[0]:
        precision = "partial"

    breakdown = {
        "id": breakdown_id,
        "line": int(stmt.get("line", 1)),
        "statementKind": stmt.get("kind", "expression"),
        "source": stmt.get("source", ""),
        "expression": expr_meta[root_id]["label"],
        "root": root_node,
        "steps": steps,
        "precision": precision,
        "shortCircuit": bool(short_circuit_flag[0]),
    }
    if stmt.get("targetDisplay"):
        breakdown["target"] = stmt["targetDisplay"]
    if error_msg:
        breakdown["error"] = error_msg
    return breakdown


def _extract_heap_entries(obj, ensure_address, enqueue_child, parent_label):
    entries = []

    def make_entry(key_text, val, child_label):
        val_type = _classify_type(val)
        item = {
            "key": key_text,
            "value": _safe_repr(val),
            "type": val_type,
        }
        if _is_heap_candidate(val):
            child_ref_id, _ = ensure_address(val)
            item["refId"] = child_ref_id
            enqueue_child(val, child_label)
        return item

    if isinstance(obj, (list, tuple)):
        for idx, item_val in enumerate(obj[:_MAX_HEAP_ENTRIES]):
            entries.append(make_entry(str(idx), item_val, f"{parent_label}[{idx}]"))
        if len(obj) > _MAX_HEAP_ENTRIES:
            entries.append({
                "key": "…",
                "value": f"+{len(obj) - _MAX_HEAP_ENTRIES} more",
                "type": "str",
            })
    elif isinstance(obj, set):
        items = list(obj)
        for idx, item_val in enumerate(items[:_MAX_HEAP_ENTRIES]):
            entries.append(make_entry(str(idx), item_val, f"{parent_label} elem"))
        if len(items) > _MAX_HEAP_ENTRIES:
            entries.append({
                "key": "…",
                "value": f"+{len(items) - _MAX_HEAP_ENTRIES} more",
                "type": "str",
            })
    elif isinstance(obj, dict):
        items = list(obj.items())
        for k, v in items[:_MAX_HEAP_ENTRIES]:
            key_text = _truncate(_safe_repr(k), 28)
            entries.append(make_entry(key_text, v, f"{parent_label}[{key_text}]"))
        if len(items) > _MAX_HEAP_ENTRIES:
            entries.append({
                "key": "…",
                "value": f"+{len(items) - _MAX_HEAP_ENTRIES} more",
                "type": "str",
            })
    else:
        raw_attrs = {}
        if hasattr(obj, "__dict__") and isinstance(obj.__dict__, dict):
            raw_attrs.update(obj.__dict__)
        elif hasattr(obj, "__slots__"):
            slots = obj.__slots__
            if isinstance(slots, str):
                slots = (slots,)
            for slot in slots:
                if hasattr(obj, slot):
                    try:
                        raw_attrs[slot] = getattr(obj, slot)
                    except BaseException:
                        pass
        count = 0
        for k, v in raw_attrs.items():
            if k.startswith("__"):
                continue
            if count >= _MAX_HEAP_ENTRIES:
                entries.append({
                    "key": "…",
                    "value": "more attributes",
                    "type": "str",
                })
                break
            entries.append(make_entry(str(k), v, f"{parent_label}.{k}"))
            count += 1
    return entries


def _build_ast_line_meta(source):
    meta = {}
    source_lines = source.splitlines()
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return meta, source_lines

    def record(lineno, kind, label, detail=""):
        existing = meta.get(lineno)
        if existing is None or (existing["kind"] == "step" and kind != "step"):
            meta[lineno] = {
                "kind": kind,
                "label": _truncate(label, 30),
                "detail": _truncate(detail, 26),
            }

    for node in ast.walk(tree):
        lineno = getattr(node, "lineno", None)
        if lineno is None:
            continue
        raw = source_lines[lineno - 1].strip() if 0 < lineno <= len(source_lines) else ""
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            record(lineno, "step", f"def {node.name}(…)", "define fn")
        elif isinstance(node, ast.ClassDef):
            record(lineno, "step", f"class {node.name}", "define class")
        elif isinstance(node, ast.If):
            record(lineno, "decision", _truncate(raw.rstrip(":"), 26), "branch")
        elif isinstance(node, (ast.While, ast.For, ast.AsyncFor)):
            record(lineno, "decision", _truncate(raw.rstrip(":"), 26), "loop")
        elif isinstance(node, ast.Return):
            record(lineno, "return", _truncate(raw, 28), "return")
        elif isinstance(node, ast.Raise):
            record(lineno, "error", _truncate(raw, 28), "raise")
        elif isinstance(node, ast.Assign):
            has_call = isinstance(node.value, ast.Call)
            record(lineno, "call" if has_call else "step", _truncate(raw, 28), "call" if has_call else "assign")
        elif isinstance(node, ast.Expr):
            has_call = isinstance(node.value, ast.Call)
            record(lineno, "call" if has_call else "step", _truncate(raw, 28), "call" if has_call else "expr")
        elif isinstance(node, (ast.AugAssign, ast.AnnAssign)):
            record(lineno, "step", _truncate(raw, 28), "update")
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            record(lineno, "step", _truncate(raw, 28), "import")
        else:
            record(lineno, "step", _truncate(raw, 28), f"line {lineno}")

    return meta, source_lines


class _StreamCapture:
    def __init__(self, stream_name, on_line):
        self._stream_name = stream_name
        self._on_line = on_line
        self._buffer = ""
        self.encoding = "utf-8"

    def write(self, data):
        if not isinstance(data, str):
            data = str(data)
        self._buffer += data
        while "\n" in self._buffer:
            line, self._buffer = self._buffer.split("\n", 1)
            self._on_line(self._stream_name, line)
        return len(data)

    def flush(self):
        if self._buffer:
            self._on_line(self._stream_name, self._buffer)
            self._buffer = ""

    def isatty(self):
        return False


def _format_syntax_error(exc, filename):
    lineno = int(exc.lineno or 1)
    msg = exc.msg or str(exc)
    exc_type = type(exc).__name__
    lines = [
        "Traceback (most recent call last):",
        f'  File "{filename}", line {lineno}',
    ]
    if exc.text:
        text_line = exc.text.rstrip("\n")
        lines.append(f"    {text_line}")
        if exc.offset and exc.offset > 0:
            caret_pad = max(0, exc.offset - 1)
            lines.append("    " + (" " * caret_pad) + "^")
    lines.append(f"{exc_type}: {msg}")
    return {
        "type": exc_type,
        "message": msg,
        "line": lineno,
        "traceback": lines,
    }


def _format_runtime_error(exc, filename):
    exc_type = type(exc).__name__
    message = str(exc)
    tb = exc.__traceback__
    # Filter to user frames for clean traceback display
    user_frames = []
    curr = tb
    while curr is not None:
        if curr.tb_frame.f_code.co_filename == filename:
            user_frames.append(curr)
        curr = curr.tb_next

    last_line = user_frames[-1].tb_lineno if user_frames else 1
    tb_lines = ["Traceback (most recent call last):"]
    for tb_entry in user_frames:
        code = tb_entry.tb_frame.f_code
        fn_name = getattr(code, "co_qualname", code.co_name)
        tb_lines.append(f'  File "{filename}", line {tb_entry.tb_lineno}, in {fn_name}')
    if message:
        tb_lines.append(f"{exc_type}: {message}")
    else:
        tb_lines.append(exc_type)

    return {
        "type": exc_type,
        "message": message or exc_type,
        "line": int(last_line),
        "traceback": tb_lines,
    }


def _layout_flowchart(nodes, edges, start_id="start"):
    if not nodes:
        return {"nodes": [], "edges": []}

    adj = {n["id"]: [] for n in nodes}
    for e in edges:
        if e["source"] in adj and e["target"] in adj:
            adj[e["source"]].append(e["target"])

    # Deterministic BFS depth from start node
    layers = {}
    queue = deque()
    if start_id in adj:
        layers[start_id] = 0
        queue.append(start_id)

    while queue:
        curr = queue.popleft()
        curr_depth = layers[curr]
        for nxt in adj.get(curr, ()):
            if nxt not in layers:
                layers[nxt] = curr_depth + 1
                queue.append(nxt)

    fallback_layer = (max(layers.values()) + 1) if layers else 0
    for n in nodes:
        if n["id"] not in layers:
            layers[n["id"]] = fallback_layer
            fallback_layer += 1

    grouped = {}
    for n in nodes:
        layer = layers[n["id"]]
        grouped.setdefault(layer, []).append(n)

    center_x = 240
    x_gap = 205
    y_gap = 84

    positioned = []
    for layer in sorted(grouped.keys()):
        row = grouped[layer]
        total_w = (len(row) - 1) * x_gap
        start_x = center_x - (total_w / 2)
        y = 16 + layer * y_gap
        for idx, node in enumerate(row):
            item = dict(node)
            item["x"] = int(round(start_x + idx * x_gap))
            item["y"] = int(y)
            positioned.append(item)

    return {"nodes": positioned, "edges": edges}


def _build_error_trace(source, program_id, filename, error, start_time):
    err_node_id = "err-1"
    nodes = [
        {"id": "start", "kind": "start", "label": "Start", "detail": filename, "line": 1},
        {
            "id": err_node_id,
            "kind": "error",
            "label": _truncate(error["type"], 26),
            "detail": _truncate(f"line {error['line']}: {error['message']}", 30),
            "line": error["line"],
        },
    ]
    edges = [
        {
            "id": "e-start-err",
            "source": "start",
            "target": err_node_id,
            "label": "error",
            "branch": "error",
        }
    ]
    flowchart = _layout_flowchart(nodes, edges, "start")
    console_entry = {
        "id": "log-0",
        "stepIndex": 0,
        "stream": "stderr",
        "text": "\n".join(error["traceback"]),
        "line": error["line"],
        "timestampLabel": "00:00.000",
    }
    snapshot = {
        "index": 0,
        "line": error["line"],
        "event": "exception",
        "description": f"{error['type']}: {error['message']}",
        "callStack": [
            {
                "id": "frame-0",
                "functionName": "<module>",
                "signature": filename,
                "line": error["line"],
                "depth": 0,
                "isActive": True,
                "locals": [],
            }
        ],
        "globals": [],
        "heap": [],
        "activeNodeId": err_node_id,
        "activeEdgeId": "e-start-err",
        "visitedNodeIds": ["start", err_node_id],
        "visitedEdgeIds": ["e-start-err"],
        "executedLines": [error["line"]],
        "consoleEntries": [console_entry],
        "error": error,
    }
    return {
        "programId": program_id,
        "sourceCode": source,
        "engine": "pyodide",
        "durationMs": int(round((time.monotonic() - start_time) * 1000)),
        "flowchart": flowchart,
        "snapshots": [snapshot],
        "finalError": error,
    }


def _ast_unparse(node):
    try:
        return ast.unparse(node)
    except BaseException:
        return ""


def _ast_parameter_specs(node):
    args = node.args
    specs = []
    posonly = list(args.posonlyargs)
    pos = list(args.args)
    all_pos = posonly + pos
    default_offset = len(all_pos) - len(args.defaults)

    def add_param(arg_node, kind, default_node):
        item = {
            "name": arg_node.arg,
            "kind": kind,
            "hasDefault": default_node is not None,
        }
        if default_node is not None:
            item["defaultSource"] = _ast_unparse(default_node)
        annotation = getattr(arg_node, "annotation", None)
        if annotation is not None:
            annotation_text = _ast_unparse(annotation)
            if annotation_text:
                item["annotation"] = annotation_text
        specs.append(item)

    for idx, arg_node in enumerate(all_pos):
        default_node = args.defaults[idx - default_offset] if idx >= default_offset else None
        kind = "positional-only" if idx < len(posonly) else "positional"
        add_param(arg_node, kind, default_node)
    if args.vararg is not None:
        add_param(args.vararg, "var-positional", None)
    for arg_node, default_node in zip(args.kwonlyargs, args.kw_defaults):
        add_param(arg_node, "keyword-only", default_node)
    if args.kwarg is not None:
        add_param(args.kwarg, "var-keyword", None)
    return specs


def _build_function_signature(node):
    args = node.args
    parts = []
    posonly = list(args.posonlyargs)
    pos = list(args.args)
    all_pos = posonly + pos
    default_offset = len(all_pos) - len(args.defaults)

    def format_param(arg_node, default_node):
        text = arg_node.arg
        annotation = getattr(arg_node, "annotation", None)
        if annotation is not None:
            annotation_text = _ast_unparse(annotation)
            if annotation_text:
                text += f": {annotation_text}"
        if default_node is not None:
            text += f"={_ast_unparse(default_node)}"
        return text

    for idx, arg_node in enumerate(all_pos):
        default_node = args.defaults[idx - default_offset] if idx >= default_offset else None
        parts.append(format_param(arg_node, default_node))
        if idx == len(posonly) - 1:
            parts.append("/")
    if args.vararg is not None:
        text = f"*{args.vararg.arg}"
        annotation = getattr(args.vararg, "annotation", None)
        if annotation is not None:
            annotation_text = _ast_unparse(annotation)
            if annotation_text:
                text += f": {annotation_text}"
        parts.append(text)
    elif args.kwonlyargs:
        parts.append("*")
    for arg_node, default_node in zip(args.kwonlyargs, args.kw_defaults):
        parts.append(format_param(arg_node, default_node))
    if args.kwarg is not None:
        text = f"**{args.kwarg.arg}"
        annotation = getattr(args.kwarg, "annotation", None)
        if annotation is not None:
            annotation_text = _ast_unparse(annotation)
            if annotation_text:
                text += f": {annotation_text}"
        parts.append(text)
    returns = getattr(node, "returns", None)
    return_suffix = ""
    if returns is not None:
        returns_text = _ast_unparse(returns)
        if returns_text:
            return_suffix = f" -> {returns_text}"
    return f"{node.name}({', '.join(parts)}){return_suffix}"


def _analyze_functions(source, filename="main.py"):
    try:
        tree = ast.parse(source, filename, "exec")
    except SyntaxError as exc:
        return json.dumps(
            {
                "functions": [],
                "topLevelStatements": [],
                "syntaxError": {
                    "message": exc.msg or str(exc),
                    "line": int(exc.lineno or 1),
                    "column": int(exc.offset or 0),
                },
            },
            ensure_ascii=False,
        )
    except BaseException as exc:
        return json.dumps(
            {
                "functions": [],
                "topLevelStatements": [],
                "syntaxError": {
                    "message": str(exc) or type(exc).__name__,
                    "line": 1,
                    "column": 0,
                },
            },
            ensure_ascii=False,
        )

    functions_by_name = {}
    for stmt in tree.body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions_by_name[stmt.name] = {
                "name": stmt.name,
                "line": int(stmt.lineno),
                "endLine": int(getattr(stmt, "end_lineno", stmt.lineno) or stmt.lineno),
                "signature": _build_function_signature(stmt),
                "parameters": _ast_parameter_specs(stmt),
                "isAsync": isinstance(stmt, ast.AsyncFunctionDef),
            }

    top_level_statements = []
    for stmt in tree.body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Import, ast.ImportFrom)):
            continue
        if (
            isinstance(stmt, ast.Expr)
            and isinstance(stmt.value, ast.Constant)
            and isinstance(stmt.value.value, str)
        ):
            continue
        summary = " ".join(_ast_unparse(stmt).split())
        top_level_statements.append(
            {
                "line": int(stmt.lineno),
                "endLine": int(getattr(stmt, "end_lineno", stmt.lineno) or stmt.lineno),
                "summary": _truncate(summary, 72),
            }
        )

    return json.dumps(
        {
            "functions": list(functions_by_name.values()),
            "topLevelStatements": top_level_statements,
        },
        ensure_ascii=False,
    )


_LITERAL_HINT = (
    "Use a Python literal such as 42, 3.14, 'text', True, [1, 2], "
    "{'a': 1}, (1, 2), or None."
)


def _find_top_level_function(tree, name):
    found = None
    for stmt in tree.body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef)) and stmt.name == name:
            found = stmt
    return found


def _prepare_function_call(function_call_json, parsed_ast):
    if not function_call_json:
        return None, None, 1
    try:
        payload = json.loads(function_call_json)
    except BaseException:
        return None, "Invalid function call request.", 1
    if not isinstance(payload, dict):
        return None, "Invalid function call request.", 1

    function_name = payload.get("functionName")
    if not isinstance(function_name, str) or not function_name:
        return None, "Choose a function to run.", 1

    target = _find_top_level_function(parsed_ast, function_name)
    if target is None:
        return None, f"Function '{function_name}' was not found at top level.", 1
    line = int(getattr(target, "lineno", 1) or 1)

    raw_arguments = payload.get("arguments", [])
    if not isinstance(raw_arguments, list):
        return None, "Invalid argument list for function call.", line

    specs = _ast_parameter_specs(target)
    spec_map = {item["name"]: item for item in specs}
    values = {}

    for raw in raw_arguments:
        if not isinstance(raw, dict):
            return None, "Invalid argument entry for function call.", line
        name = raw.get("name")
        source = raw.get("valueSource")
        if not isinstance(name, str) or name not in spec_map:
            label = str(name) if name is not None else "<unknown>"
            return None, f"Unknown argument '{label}' for {function_name}().", line
        if name in values:
            return None, f"Argument '{name}' was supplied more than once.", line
        if not isinstance(source, str):
            return None, f"Invalid value for argument '{name}' of {function_name}().", line
        text = source.strip()
        if not text:
            continue
        try:
            value = ast.literal_eval(text)
        except BaseException as exc:
            detail = str(exc).strip() or type(exc).__name__
            return (
                None,
                f"Invalid value for argument '{name}' of {function_name}(): {detail}. {_LITERAL_HINT}",
                line,
            )
        kind = spec_map[name]["kind"]
        if kind == "var-positional":
            if isinstance(value, tuple):
                pass
            elif isinstance(value, list):
                value = tuple(value)
            else:
                return (
                    None,
                    f"Argument '*{name}' for {function_name}() must be a tuple literal, e.g. (1, 2).",
                    line,
                )
        elif kind == "var-keyword":
            if not isinstance(value, dict):
                return (
                    None,
                    f"Argument '**{name}' for {function_name}() must be a dict literal with string keys, e.g. {{'verbose': True}}.",
                    line,
                )
            for key in value.keys():
                if not isinstance(key, str):
                    return (
                        None,
                        f"Argument '**{name}' for {function_name}() requires string keys.",
                        line,
                    )
        values[name] = value

    for spec in specs:
        if spec["kind"] in ("positional-only", "positional", "keyword-only"):
            if not spec["hasDefault"] and spec["name"] not in values:
                return (
                    None,
                    f"Missing required argument '{spec['name']}' for {function_name}().",
                    line,
                )

    return (
        {
            "functionName": function_name,
            "line": line,
            "values": values,
            "isAsync": isinstance(target, ast.AsyncFunctionDef),
        },
        None,
        line,
    )


def _trace_user_code(
    source,
    filename="main.py",
    program_id="main",
    max_steps=500,
    timeout_ms=5000,
    function_call_json="",
):
    started_at = time.monotonic()
    deadline = started_at + (max(100, int(timeout_ms)) / 1000.0)
    max_steps = max(1, min(int(max_steps), 10000))
    input_wait_total = [0.0]

    def active_elapsed_ms():
        elapsed = (time.monotonic() - started_at - input_wait_total[0]) * 1000.0
        return max(0, int(round(elapsed)))

    # 1. Compile user source first to catch SyntaxError cleanly
    try:
        parsed_ast = ast.parse(source, filename, "exec")
    except SyntaxError as exc:
        err = _format_syntax_error(exc, filename)
        return json.dumps(
            _build_error_trace(source, program_id, filename, err, started_at),
            ensure_ascii=False,
        )

    prepared_call, call_error_message, call_error_line = _prepare_function_call(
        function_call_json,
        parsed_ast,
    )
    if call_error_message is not None:
        call_error = {
            "type": "ArgumentError",
            "message": call_error_message,
            "line": int(call_error_line),
            "traceback": [
                "Traceback (most recent call last):",
                f'  File "{filename}", line {int(call_error_line)}, in <module>',
                f"ArgumentError: {call_error_message}",
            ],
        }
        return json.dumps(
            _build_error_trace(source, program_id, filename, call_error, started_at),
            ensure_ascii=False,
        )

    if prepared_call is not None and prepared_call["isAsync"]:
        async_name = prepared_call["functionName"]
        async_message = (
            f"Async function '{async_name}()' cannot be run in Run Function mode because "
            "Python executes synchronously in the browser worker. Define it as a regular "
            "def function instead."
        )
        async_error = {
            "type": "UnsupportedFunctionError",
            "message": async_message,
            "line": int(prepared_call["line"]),
            "traceback": [
                "Traceback (most recent call last):",
                f'  File "{filename}", line {int(prepared_call["line"])}, in <module>',
                f"UnsupportedFunctionError: {async_message}",
            ],
        }
        return json.dumps(
            _build_error_trace(source, program_id, filename, async_error, started_at),
            ensure_ascii=False,
        )

    # Inject an internal re-raise guard into bare except / except BaseException
    # handlers so infinite loops cannot swallow _TraceAbort after CPython disables
    # sys.settrace on callback exception.
    class _AbortGuardTransformer(ast.NodeTransformer):
        def visit_ExceptHandler(self, node):
            self.generic_visit(node)
            catches_base = node.type is None or (
                isinstance(node.type, ast.Name) and node.type.id == "BaseException"
            ) or (
                isinstance(node.type, ast.Tuple)
                and any(isinstance(elt, ast.Name) and elt.id == "BaseException" for elt in node.type.elts)
            )
            if catches_base:
                guard = ast.If(
                    test=ast.Call(
                        func=ast.Name(id="__trace_check__", ctx=ast.Load()),
                        args=[],
                        keywords=[],
                    ),
                    body=[ast.Raise(exc=None, cause=None)],
                    orelse=[],
                )
                ast.copy_location(guard, node)
                ast.fix_missing_locations(guard)
                node.body = [guard] + node.body
            return node

    expr_meta = {}
    stmt_meta = {}
    line_stmt_ids = {}
    try:
        expr_meta, stmt_meta, line_stmt_ids = _build_expression_metadata(source, parsed_ast)
        instrumented_ast = _ExpressionInstrumenter(expr_meta).visit(copy.deepcopy(parsed_ast))
        guarded_ast = _AbortGuardTransformer().visit(instrumented_ast)
        ast.fix_missing_locations(guarded_ast)
        code_obj = compile(guarded_ast, filename, "exec")
    except BaseException:
        # Instrumentation must never break execution; fall back to the
        # original program with only the abort guard injected.
        expr_meta = {}
        stmt_meta = {}
        line_stmt_ids = {}
        fallback_ast = _AbortGuardTransformer().visit(copy.deepcopy(parsed_ast))
        ast.fix_missing_locations(fallback_ast)
        code_obj = compile(fallback_ast, filename, "exec")

    line_meta, source_lines = _build_ast_line_meta(source)

    # State for trace capture
    snapshots = []
    console_entries = []
    console_truncated = [False]

    flow_nodes = [
        {"id": "start", "kind": "start", "label": "Start", "detail": filename, "line": 1},
    ]
    flow_node_map = {}  # key -> node_id
    flow_edges = []
    flow_edge_map = {}  # (src, dst) -> edge_id
    last_node_id = "start"
    prev_step_mapped = True

    frame_uids = {}      # id(frame) -> logical uid string
    frame_counter = 0
    prev_locals_by_uid = {}  # uid -> {name: formatted_value}
    prev_globals = {}        # {name: formatted_value}
    expr_sessions = {}       # uid -> active expression capture session
    frame_refs_by_uid = {}   # uid -> frame (kept for end-of-execution flush)
    last_module_breakdowns = []
    last_error_breakdowns = []

    obj_addresses = {}   # id(obj) -> ("heap-N", "0x1000")
    obj_keepalive = {}   # id(obj) -> obj (prevents id reuse during trace)
    addr_counter = 0
    prev_heap_entries = {}  # ref_id -> {key: value}

    abort_exception = None
    active_line_ref = [1]
    exc_origin_by_id = {}       # id(exc_value) -> origin line
    last_exc_stack_by_id = {}   # id(exc_value) -> call_stack at origin frame

    def ensure_address(obj):
        nonlocal addr_counter
        oid = id(obj)
        existing = obj_addresses.get(oid)
        if existing is not None:
            return existing
        ref_id = f"heap-{addr_counter}"
        hex_addr = f"0x{0x1000 + addr_counter * 0x10:04x}"
        addr_counter += 1
        obj_addresses[oid] = (ref_id, hex_addr)
        obj_keepalive[oid] = obj
        return (ref_id, hex_addr)

    def ensure_flow_node(func_name, lineno, event, exc_type=None, exc_origin_line=None, allow_overflow=False):
        nonlocal last_node_id, prev_step_mapped
        if event == "exception" and exc_type is not None:
            origin = exc_origin_line if exc_origin_line is not None else lineno
            key = ("__err__", origin, exc_type)
        else:
            key = (func_name, lineno)

        existing = flow_node_map.get(key)
        if existing is not None:
            node_id = existing
        elif not allow_overflow and len(flow_nodes) >= _MAX_FLOW_NODES:
            # Never alias unmapped overflow lines onto an unrelated existing node.
            prev_step_mapped = False
            return None, None
        else:
            meta = line_meta.get(lineno)
            if event == "exception" and exc_type is not None:
                kind = "error"
                label = _truncate(exc_type, 26)
                detail = f"line {lineno}"
            elif event == "call" and func_name != "<module>":
                kind = "call"
                label = _truncate(func_name, 26)
                detail = "call frame"
            elif meta is not None:
                kind = meta["kind"]
                label = meta["label"]
                detail = meta["detail"]
            else:
                raw = source_lines[lineno - 1].strip() if 0 < lineno <= len(source_lines) else f"line {lineno}"
                kind = "return" if event == "return" else "step"
                label = _truncate(raw or f"line {lineno}", 28)
                detail = event

            node_id = f"n-{len(flow_nodes)}"
            flow_node_map[key] = node_id
            flow_nodes.append({
                "id": node_id,
                "kind": kind,
                "label": label,
                "detail": detail,
                "line": int(lineno),
            })

        edge_id = None
        if prev_step_mapped and node_id != last_node_id:
            edge_key = (last_node_id, node_id)
            existing_edge = flow_edge_map.get(edge_key)
            if existing_edge is not None:
                edge_id = existing_edge
            else:
                edge_id = f"e-{len(flow_edges)}"
                edge_obj = {
                    "id": edge_id,
                    "source": last_node_id,
                    "target": node_id,
                }
                if event == "call":
                    edge_obj["branch"] = "call"
                elif event == "return":
                    edge_obj["branch"] = "return"
                elif event == "exception":
                    edge_obj["branch"] = "error"
                    edge_obj["label"] = "raise"
                flow_edge_map[edge_key] = edge_id
                flow_edges.append(edge_obj)

        last_node_id = node_id
        prev_step_mapped = True
        return node_id, edge_id

    def build_vars(mapping, prev_map, heap_queue, owner_labels, is_return_frame=False):
        variables = []
        next_map = {}
        for name, val in mapping.items():
            if name in _IGNORED_NAMES or str(name).startswith("__trace_"):
                continue
            val_type = _classify_type(val)
            formatted = _safe_repr(val)
            next_map[name] = formatted
            prev_val = prev_map.get(name)
            if prev_val is None:
                change = "returned" if (is_return_frame and name == "result") else "created"
            elif prev_val != formatted:
                change = "updated"
            else:
                change = "unchanged"

            entry = {
                "name": str(name),
                "type": val_type,
                "value": formatted,
                "change": change,
            }
            if change == "updated" and prev_val is not None:
                entry["previousValue"] = prev_val
            if _is_heap_candidate(val):
                ref_id, _ = ensure_address(val)
                entry["refId"] = ref_id
                heap_queue.append((val, str(name)))
                owner_labels.setdefault(ref_id, []).append(str(name))
            variables.append(entry)
        return variables, next_map

    def make_timestamp():
        elapsed_ms = active_elapsed_ms()
        mins = elapsed_ms // 60000
        secs = (elapsed_ms % 60000) // 1000
        ms = elapsed_ms % 1000
        return f"{mins:02d}:{secs:02d}.{ms:03d}"

    def on_console_line(stream_name, text):
        step_idx = max(0, len(snapshots))
        if len(console_entries) >= _MAX_CONSOLE_ENTRIES:
            if not console_truncated[0]:
                console_truncated[0] = True
                console_entries.append({
                    "id": f"log-{len(console_entries)}",
                    "stepIndex": step_idx,
                    "stream": "system",
                    "text": f"Console output truncated after {_MAX_CONSOLE_ENTRIES:,} entries to keep memory bounded.",
                    "line": int(active_line_ref[0]),
                    "timestampLabel": make_timestamp(),
                })
            return
        console_entries.append({
            "id": f"log-{len(console_entries)}",
            "stepIndex": step_idx,
            "stream": stream_name,
            "text": text,
            "line": int(active_line_ref[0]),
            "timestampLabel": make_timestamp(),
        })

    def get_frame_uid(frame):
        nonlocal frame_counter
        fid = id(frame)
        uid = frame_uids.get(fid)
        if uid is None:
            uid = f"frame-{frame_counter}"
            frame_counter += 1
            frame_uids[fid] = uid
        frame_refs_by_uid[uid] = frame
        return uid

    def trace_expr_record(node_id, value):
        try:
            frame = sys._getframe(1)
            if frame is not None and frame.f_code.co_filename == filename:
                uid = get_frame_uid(frame)
                session = expr_sessions.get(uid)
                if session is not None and node_id not in session["seen"]:
                    rec = {
                        "nodeId": node_id,
                        "value": _observed_repr(value),
                        "type": _classify_type(value),
                        "order": len(session["records"]),
                    }
                    session["records"].append(rec)
                    session["seen"][node_id] = rec
        except BaseException:
            pass
        return value

    def attach_expressions(snapshot_index, breakdowns):
        try:
            if not breakdowns or snapshot_index is None:
                return
            if snapshot_index < 0 or snapshot_index >= len(snapshots):
                return
            existing = snapshots[snapshot_index].get("expressions")
            if existing is None:
                snapshots[snapshot_index]["expressions"] = [dict(item) for item in breakdowns]
                return
            seen_ids = {item.get("id") for item in existing}
            for item in breakdowns:
                if item.get("id") not in seen_ids:
                    existing.append(dict(item))
                    seen_ids.add(item.get("id"))
        except BaseException:
            pass

    def flush_expr_session(frame, error_msg=None):
        nonlocal last_module_breakdowns, last_error_breakdowns
        try:
            if frame is None:
                return []
            uid = get_frame_uid(frame)
            session = expr_sessions.pop(uid, None)
            if session is None:
                return []
            stmt_ids = session.get("stmtIds", [])
            if not stmt_ids:
                return []
            records = {}
            for rec in session.get("records", []):
                node_id = rec.get("nodeId")
                if node_id is not None and node_id not in records:
                    records[node_id] = rec
            snap_idx = session.get("snapshotIndex")
            pre_locals = {}
            if snap_idx is not None and 0 <= snap_idx < len(snapshots):
                pre_snap = snapshots[snap_idx]
                call_stack = pre_snap.get("callStack") or []
                if call_stack:
                    for item in call_stack[-1].get("locals", []):
                        pre_locals[item.get("name")] = item.get("value")
            frame_locals = _read_frame_locals(frame)
            breakdowns = []
            for sid in stmt_ids:
                stmt = stmt_meta.get(sid)
                if stmt is None:
                    continue
                breakdown_id = f"expr-{snap_idx}-{sid}"
                breakdown = _build_expression_breakdown(
                    stmt,
                    expr_meta,
                    records,
                    frame_locals,
                    pre_locals,
                    error_msg,
                    breakdown_id,
                )
                if breakdown is not None:
                    breakdowns.append(breakdown)
            if not breakdowns:
                return []
            if snap_idx is not None and 0 <= snap_idx < len(snapshots):
                existing = snapshots[snap_idx].get("expressions")
                if existing is None:
                    snapshots[snap_idx]["expressions"] = list(breakdowns)
                else:
                    existing_ids = {item.get("id") for item in existing}
                    for item in breakdowns:
                        if item.get("id") not in existing_ids:
                            existing.append(item)
                            existing_ids.add(item.get("id"))
            if error_msg:
                last_error_breakdowns = breakdowns
            try:
                if getattr(frame.f_code, "co_name", "") == "<module>":
                    last_module_breakdowns = breakdowns
            except BaseException:
                pass
            return breakdowns
        except BaseException:
            return []

    def start_expr_session(frame, lineno, snapshot_index):
        try:
            uid = get_frame_uid(frame)
            stmt_ids = list(line_stmt_ids.get(int(lineno), []))
            if not stmt_ids:
                expr_sessions.pop(uid, None)
                return
            expr_sessions[uid] = {
                "snapshotIndex": snapshot_index,
                "line": int(lineno),
                "stmtIds": stmt_ids,
                "records": [],
                "seen": {},
            }
        except BaseException:
            pass

    def format_signature(frame):
        code = frame.f_code
        name = getattr(code, "co_qualname", code.co_name)
        if name == "<module>":
            return filename
        argcount = code.co_argcount + code.co_kwonlyargcount
        varnames = code.co_varnames[:argcount]
        parts = []
        frame_locals = _read_frame_locals(frame)
        for arg_name in varnames[:4]:
            if arg_name in frame_locals:
                parts.append(f"{arg_name}={_truncate(_safe_repr(frame_locals[arg_name]), 20)}")
            else:
                parts.append(arg_name)
        if len(varnames) > 4:
            parts.append("…")
        return _truncate(f"{name}({', '.join(parts)})", 44)

    def collect_heap_objects(heap_queue, owner_labels, update_prev=True):
        heap_list = []
        seen_refs = set()
        queued_refs = set()
        for existing_obj, _ in heap_queue:
            er, _ = ensure_address(existing_obj)
            queued_refs.add(er)

        def enqueue_child(child_obj, child_label):
            child_ref, _ = ensure_address(child_obj)
            if child_ref not in queued_refs and child_ref not in seen_refs:
                queued_refs.add(child_ref)
                heap_queue.append((child_obj, child_label))

        q_idx = 0
        while q_idx < len(heap_queue):
            obj, fallback_label = heap_queue[q_idx]
            q_idx += 1
            ref_id, hex_addr = ensure_address(obj)
            if ref_id in seen_refs:
                continue
            seen_refs.add(ref_id)
            if len(heap_list) >= _MAX_HEAP_OBJECTS:
                break

            entries = _extract_heap_entries(obj, ensure_address, enqueue_child, fallback_label)
            prev_entries = prev_heap_entries.get(ref_id)
            is_created = prev_entries is None
            mutated = False
            curr_map = {}
            for item in entries:
                curr_map[item["key"]] = f"{item['value']}|{item.get('refId', '')}"
                if prev_entries is None:
                    item["changed"] = True
                elif prev_entries.get(item["key"]) != curr_map[item["key"]]:
                    item["changed"] = True
                    mutated = True
            if prev_entries is not None and len(prev_entries) != len(curr_map):
                mutated = True
            if update_prev:
                prev_heap_entries[ref_id] = curr_map

            labels = owner_labels.get(ref_id, [fallback_label])
            dedup_labels = list(dict.fromkeys(labels))
            label_text = _truncate(" / ".join(dedup_labels[:2]), 32)
            obj_type = _classify_type(obj)
            if obj_type not in ("list", "dict", "tuple", "set", "object"):
                obj_type = "object"

            heap_payload = {
                "id": ref_id,
                "type": obj_type,
                "label": label_text,
                "address": hex_addr,
                "entries": entries,
            }
            if not isinstance(obj, (list, dict, tuple, set)):
                cls_name = type(obj).__name__
                heap_payload["className"] = cls_name
                heap_payload["label"] = f"{cls_name} ({label_text})" if label_text else cls_name
            if is_created:
                heap_payload["created"] = True
            elif mutated:
                heap_payload["mutated"] = True
            heap_list.append(heap_payload)
        return heap_list

    def capture_snapshot(frame, event, arg, mapped_event, description, exc_obj=None, error_payload=None):
        nonlocal prev_globals
        lineno = int(frame.f_lineno or 1) if frame is not None else int(active_line_ref[0])
        active_line_ref[0] = lineno

        # Collect call stack bottom-to-top containing only user frames
        user_stack = []
        cursor = frame
        while cursor is not None:
            if cursor.f_code.co_filename == filename:
                user_stack.append(cursor)
            cursor = cursor.f_back
        user_stack.reverse()

        heap_queue = []
        owner_labels = {}

        # Build module globals from the bottom frame
        raw_globals = user_stack[0].f_globals if user_stack else {}
        globals_list, next_globals = build_vars(raw_globals, prev_globals, heap_queue, owner_labels)
        prev_globals = next_globals

        call_stack = []
        for depth, stk_frame in enumerate(user_stack):
            uid = get_frame_uid(stk_frame)
            code = stk_frame.f_code
            fn_name = getattr(code, "co_qualname", code.co_name)
            is_active = depth == len(user_stack) - 1
            prev_loc = prev_locals_by_uid.get(uid, {})
            frame_locals_source = _read_frame_locals(stk_frame)
            if frame_locals_source is stk_frame.f_globals:
                frame_locals = [dict(v) for v in globals_list]
            else:
                frame_locals, next_loc = build_vars(
                    frame_locals_source,
                    prev_loc,
                    heap_queue,
                    owner_labels,
                    is_return_frame=(is_active and event == "return"),
                )
                prev_locals_by_uid[uid] = next_loc

            frame_payload = {
                "id": uid,
                "functionName": fn_name,
                "signature": format_signature(stk_frame),
                "line": int(stk_frame.f_lineno or 1),
                "depth": depth,
                "isActive": is_active,
                "locals": frame_locals,
            }
            if is_active and event == "return" and fn_name != "<module>":
                frame_payload["returnValue"] = _safe_repr(arg)
            call_stack.append(frame_payload)

        # BFS serialize heap objects including nested & circular references
        heap_list = collect_heap_objects(heap_queue, owner_labels, update_prev=True)

        active_fn = getattr(frame.f_code, "co_qualname", frame.f_code.co_name) if frame is not None else "<module>"
        exc_type_name = type(exc_obj).__name__ if exc_obj is not None else (error_payload["type"] if error_payload else None)
        exc_origin_line = None
        if exc_obj is not None:
            exc_origin_line = exc_origin_by_id.setdefault(id(exc_obj), lineno)
        elif error_payload is not None:
            exc_origin_line = int(error_payload["line"])
        active_node_id, active_edge_id = ensure_flow_node(
            active_fn,
            lineno,
            event,
            exc_type_name,
            exc_origin_line,
        )
        if exc_obj is not None and id(exc_obj) not in last_exc_stack_by_id:
            last_exc_stack_by_id[id(exc_obj)] = call_stack

        snap = {
            "index": len(snapshots),
            "line": lineno,
            "event": mapped_event,
            "description": description,
            "callStack": call_stack,
            "globals": globals_list,
            "heap": heap_list,
            "activeNodeId": active_node_id if active_node_id is not None else "",
            "visitedNodeIds": [],
            "visitedEdgeIds": [],
            "executedLines": [],
            "consoleEntries": [],
        }
        if active_edge_id is not None:
            snap["activeEdgeId"] = active_edge_id
        if error_payload is not None:
            snap["error"] = error_payload
        snapshots.append(snap)
        return len(snapshots) - 1

    def check_limits(lineno):
        nonlocal abort_exception
        if abort_exception is not None:
            raise abort_exception
        if time.monotonic() > deadline:
            abort_exception = _TraceAbort(
                "TimeoutError",
                f"Execution timed out after {int(timeout_ms)} ms (possible infinite loop).",
                lineno,
            )
            raise abort_exception
        if len(snapshots) >= max_steps:
            abort_exception = _TraceAbort(
                "TraceLimitError",
                f"Execution stopped after reaching the configured limit of {max_steps:,} steps on line {lineno}.",
                lineno,
            )
            raise abort_exception

    def describe_line(frame):
        lineno = int(frame.f_lineno or 1)
        raw = source_lines[lineno - 1].strip() if 0 < lineno <= len(source_lines) else ""
        if raw:
            return _truncate(f"Execute: {raw}", 96)
        return f"Execute line {lineno}."

    def trace_fn(frame, event, arg):
        if frame.f_code.co_filename != filename:
            return None

        lineno = int(frame.f_lineno or 1)
        check_limits(lineno)

        code = frame.f_code
        fn_name = getattr(code, "co_qualname", code.co_name)

        if event == "call":
            if fn_name == "<module>":
                # Wait for the first line event for a cleaner start snapshot
                return trace_fn
            sig = format_signature(frame)
            capture_snapshot(
                frame,
                "call",
                arg,
                "call",
                f"Call {sig}.",
            )
            return trace_fn

        if event == "line":
            flush_expr_session(frame)
            mapped = "module_start" if not snapshots else "line"
            snap_idx = capture_snapshot(
                frame,
                "line",
                arg,
                mapped,
                describe_line(frame),
            )
            start_expr_session(frame, lineno, snap_idx)
            return trace_fn

        if event == "return":
            if fn_name == "<module>":
                flush_expr_session(frame)
                frame_uids.pop(id(frame), None)
                return None
            breakdowns = flush_expr_session(frame)
            uid = frame_uids.pop(id(frame), None)
            # Put uid back briefly so snapshot links to the returning frame
            if uid is not None:
                frame_uids[id(frame)] = uid
            snap_idx = capture_snapshot(
                frame,
                "return",
                arg,
                "return",
                f"Return {_safe_repr(arg)} from {fn_name}.",
            )
            attach_expressions(snap_idx, breakdowns)
            frame_uids.pop(id(frame), None)
            if uid is not None:
                prev_locals_by_uid.pop(uid, None)
            return None

        if event == "exception":
            exc_type, exc_value, _ = arg
            if isinstance(exc_value, _TraceAbort):
                raise exc_value
            type_name = exc_type.__name__ if exc_type else "Exception"
            msg = str(exc_value) if exc_value else type_name
            error_text = f"{type_name}: {msg}"
            breakdowns = flush_expr_session(frame, error_msg=error_text)
            snap_idx = capture_snapshot(
                frame,
                "exception",
                arg,
                "exception",
                f"{type_name} raised: {_truncate(msg, 72)}",
                exc_obj=exc_value,
            )
            attach_expressions(snap_idx, breakdowns)
            return trace_fn

        return trace_fn

    stdout_cap = _StreamCapture("stdout", on_console_line)
    stderr_cap = _StreamCapture("stderr", on_console_line)
    orig_stdout = sys.stdout
    orig_stderr = sys.stderr
    orig_trace = sys.gettrace()
    saved_warning_filters = list(warnings.filters)
    warnings.filterwarnings(
        "ignore",
        message=r"assigning None to unbound local",
        category=RuntimeWarning,
    )

    orig_input = builtins.input

    def _trace_input(prompt=None, /):
        nonlocal deadline
        prompt_text = "" if prompt is None else str(prompt)
        stdout_cap.flush()
        step_idx = max(0, len(snapshots))
        record_entry = len(console_entries) < _MAX_CONSOLE_ENTRIES
        entry = {
            "id": f"log-{len(console_entries)}",
            "stepIndex": step_idx,
            "stream": "input",
            "text": prompt_text,
            "line": int(active_line_ref[0]),
            "timestampLabel": make_timestamp(),
        }
        if record_entry:
            console_entries.append(entry)
        elif not console_truncated[0]:
            console_truncated[0] = True
            console_entries.append({
                "id": f"log-{len(console_entries)}",
                "stepIndex": step_idx,
                "stream": "system",
                "text": f"Console output truncated after {_MAX_CONSOLE_ENTRIES:,} entries to keep memory bounded.",
                "line": int(active_line_ref[0]),
                "timestampLabel": make_timestamp(),
            })
        bridge = globals().get("__trace_input_bridge__")
        if bridge is None:
            if record_entry and console_entries and console_entries[-1] is entry:
                console_entries.pop()
            raise RuntimeError(
                "Interactive input() is unavailable because the input bridge is not initialized."
            )
        wait_started = time.monotonic()
        try:
            raw_value = bridge(prompt_text, int(active_line_ref[0]))
        except BaseException as bridge_exc:
            if record_entry and console_entries and console_entries[-1] is entry:
                console_entries.pop()
            raise RuntimeError(
                f"Interactive input() could not be completed: {bridge_exc}"
            ) from None
        finally:
            waited = max(0.0, time.monotonic() - wait_started)
            input_wait_total[0] += waited
            deadline += waited
        value = raw_value if isinstance(raw_value, str) else str(raw_value)
        if record_entry:
            entry["text"] = prompt_text + value
            entry["inputPrompt"] = prompt_text
            entry["inputValue"] = value
        return value

    user_globals = {
        "__name__": "__main__",
        "__file__": filename,
        "__builtins__": builtins,
        "__trace_check__": lambda: abort_exception is not None,
        "__trace_expr_record__": trace_expr_record,
    }

    final_error = None
    fatal_exc_id = None
    function_run_summary = None
    try:
        sys.stdout = stdout_cap
        sys.stderr = stderr_cap
        sys.settrace(trace_fn)
        builtins.input = _trace_input
        exec(code_obj, user_globals)
        if prepared_call is not None:
            fn_name = prepared_call["functionName"]
            fn = user_globals.get(fn_name)
            if not callable(fn):
                raise RuntimeError(
                    f"Function '{fn_name}' is not callable after module execution."
                )
            try:
                runtime_sig = inspect.signature(fn)
            except BaseException:
                raise RuntimeError(f"Unable to inspect the signature of {fn_name}().")

            values = prepared_call["values"]
            params = list(runtime_sig.parameters.values())
            pos_params = [
                param
                for param in params
                if param.kind in (
                    inspect.Parameter.POSITIONAL_ONLY,
                    inspect.Parameter.POSITIONAL_OR_KEYWORD,
                )
            ]
            varargs_params = [
                param for param in params if param.kind == inspect.Parameter.VAR_POSITIONAL
            ]
            varargs_values = ()
            if varargs_params and varargs_params[0].name in values:
                varargs_values = tuple(values[varargs_params[0].name])

            last_supplied_index = -1
            for idx, param in enumerate(pos_params):
                if param.name in values:
                    last_supplied_index = idx
            target_count = len(pos_params) if varargs_values else last_supplied_index + 1

            pos_args = []
            for idx in range(max(0, target_count)):
                param = pos_params[idx]
                if param.name in values:
                    pos_args.append(values[param.name])
                elif param.default is not inspect.Parameter.empty:
                    pos_args.append(param.default)
                else:
                    raise RuntimeError(f"Missing required argument '{param.name}' for {fn_name}().")
            if varargs_values:
                pos_args.extend(varargs_values)

            kw_args = {}
            for param in params:
                if param.kind == inspect.Parameter.KEYWORD_ONLY:
                    if param.name in values:
                        kw_args[param.name] = values[param.name]
                    elif param.default is inspect.Parameter.empty:
                        raise RuntimeError(f"Missing required argument '{param.name}' for {fn_name}().")
                elif param.kind == inspect.Parameter.VAR_KEYWORD:
                    if param.name in values:
                        for key, value in values[param.name].items():
                            if key in kw_args:
                                raise TypeError(
                                    f"{fn_name}() got multiple values for keyword argument '{key}'"
                                )
                            kw_args[key] = value

            bound = None
            try:
                bound = runtime_sig.bind(*pos_args, **kw_args)
                bound.apply_defaults()
            except BaseException:
                bound = None

            invocation_parts = []
            tracked_args = []
            if bound is not None:
                for arg_name, arg_value in bound.arguments.items():
                    invocation_parts.append(f"{arg_name}={_safe_repr(arg_value)}")
                    if _is_heap_candidate(arg_value):
                        tracked_args.append(
                            (arg_name, arg_value, _safe_repr(arg_value), _classify_type(arg_value))
                        )
            invocation = _truncate(f"{fn_name}({', '.join(invocation_parts)})", 180)

            result_value = fn(*pos_args, **kw_args)
            if inspect.iscoroutine(result_value):
                result_value.close()
                raise RuntimeError(
                    f"Function '{fn_name}()' returned a coroutine and cannot be run in "
                    "Run Function mode. Define it as a regular def function instead."
                )

            changed_arguments = []
            for arg_name, arg_ref, before_text, arg_type in tracked_args:
                after_text = _safe_repr(arg_ref)
                if after_text != before_text:
                    changed_arguments.append(
                        {
                            "name": arg_name,
                            "type": arg_type,
                            "before": before_text,
                            "after": after_text,
                        }
                    )
            function_run_summary = {
                "functionName": fn_name,
                "invocation": invocation,
                "returnValue": _safe_repr(result_value),
                "returnType": _classify_type(result_value),
                "changedArguments": changed_arguments,
            }
    except _TraceAbort as abort_exc:
        stdout_cap.flush()
        stderr_cap.flush()
        final_error = {
            "type": abort_exc.error_type,
            "message": abort_exc.message,
            "line": int(abort_exc.line or active_line_ref[0]),
            "traceback": [
                f"{abort_exc.error_type}: {abort_exc.message}",
            ],
        }
    except BaseException as exc:
        stdout_cap.flush()
        stderr_cap.flush()
        if abort_exception is not None:
            final_error = {
                "type": abort_exception.error_type,
                "message": abort_exception.message,
                "line": int(abort_exception.line or active_line_ref[0]),
                "traceback": [
                    f"{abort_exception.error_type}: {abort_exception.message}",
                ],
            }
        else:
            fatal_exc_id = id(exc)
            final_error = _format_runtime_error(exc, filename)
    finally:
        sys.settrace(orig_trace)
        builtins.input = orig_input
        stdout_cap.flush()
        stderr_cap.flush()
        sys.stdout = orig_stdout
        sys.stderr = orig_stderr
        warnings.filters[:] = saved_warning_filters
        mutate_warning_filters = getattr(warnings, "_filters_mutated", None)
        if mutate_warning_filters is not None:
            mutate_warning_filters()

    # If a bare except swallowed _TraceAbort, enforce it here
    if final_error is None and abort_exception is not None:
        final_error = {
            "type": abort_exception.error_type,
            "message": abort_exception.message,
            "line": int(abort_exception.line or active_line_ref[0]),
            "traceback": [f"{abort_exception.error_type}: {abort_exception.message}"],
        }

    # Flush any expression capture session still open on the final frame
    try:
        for leftover_uid in list(expr_sessions.keys()):
            leftover_frame = frame_refs_by_uid.get(leftover_uid)
            if leftover_frame is not None:
                flush_expr_session(leftover_frame)
    except BaseException:
        pass

    # Add completion or fatal error terminal snapshot
    if final_error is not None:
        err_entry = {
            "id": f"log-{len(console_entries)}",
            "stepIndex": len(snapshots),
            "stream": "stderr",
            "text": "\n".join(final_error["traceback"]),
            "line": final_error["line"],
            "timestampLabel": make_timestamp(),
        }
        console_entries.append(err_entry)

        err_line = final_error["line"]
        err_node_id, err_edge_id = ensure_flow_node(
            "__err__",
            err_line,
            "exception",
            final_error["type"],
            err_line,
            allow_overflow=True,
        )

        last_snap = snapshots[-1] if snapshots else None
        saved_stack = last_exc_stack_by_id.get(fatal_exc_id) if fatal_exc_id is not None else None
        term_call_stack = (
            saved_stack
            if saved_stack
            else (
                last_snap["callStack"]
                if last_snap
                else [
                    {
                        "id": "frame-0",
                        "functionName": "<module>",
                        "signature": filename,
                        "line": err_line,
                        "depth": 0,
                        "isActive": True,
                        "locals": [],
                    }
                ]
            )
        )
        term_snap = {
            "index": len(snapshots),
            "line": err_line,
            "event": "exception",
            "description": f"{final_error['type']}: {final_error['message']}",
            "callStack": term_call_stack,
            "globals": last_snap["globals"] if last_snap else [],
            "heap": last_snap["heap"] if last_snap else [],
            "activeNodeId": err_node_id if err_node_id is not None else "",
            "visitedNodeIds": [],
            "visitedEdgeIds": [],
            "executedLines": [],
            "consoleEntries": [],
            "error": final_error,
        }
        if err_edge_id is not None:
            term_snap["activeEdgeId"] = err_edge_id
        matching_error_exprs = [
            item for item in last_error_breakdowns if item.get("line") == err_line
        ]
        if matching_error_exprs:
            term_snap["expressions"] = [dict(item) for item in matching_error_exprs]
        snapshots.append(term_snap)
    else:
        # Build clean final globals snapshot reflecting final line & flushed stdout
        end_line = int(active_line_ref[0])
        end_node_id = "end"
        flow_nodes.append({
            "id": end_node_id,
            "kind": "end",
            "label": "Done",
            "detail": "exit 0",
            "line": end_line,
        })
        end_edge_id = None
        if prev_step_mapped and last_node_id != end_node_id:
            end_edge_id = f"e-{len(flow_edges)}"
            flow_edges.append({
                "id": end_edge_id,
                "source": last_node_id,
                "target": end_node_id,
            })

        heap_queue = []
        owner_labels = {}
        final_globals, _ = build_vars(user_globals, prev_globals, heap_queue, owner_labels)
        final_heap = collect_heap_objects(heap_queue, owner_labels, update_prev=False)

        if function_run_summary is not None:
            done_description = (
                f"Finished {function_run_summary['functionName']} → "
                f"{_truncate(function_run_summary['returnValue'], 48)}."
            )
        else:
            done_description = "Execution finished cleanly."
        done_snap = {
            "index": len(snapshots),
            "line": end_line,
            "event": "complete",
            "description": done_description,
            "callStack": [
                {
                    "id": "frame-done",
                    "functionName": "<module>",
                    "signature": filename,
                    "line": end_line,
                    "depth": 0,
                    "isActive": True,
                    "locals": [dict(v) for v in final_globals],
                }
            ],
            "globals": final_globals,
            "heap": final_heap,
            "activeNodeId": end_node_id,
            "visitedNodeIds": [],
            "visitedEdgeIds": [],
            "executedLines": [],
            "consoleEntries": [],
        }
        if end_edge_id is not None:
            done_snap["activeEdgeId"] = end_edge_id
        if last_module_breakdowns:
            done_snap["expressions"] = [dict(item) for item in last_module_breakdowns]
        snapshots.append(done_snap)

    flowchart = _layout_flowchart(flow_nodes, flow_edges, "start")

    result = {
        "programId": program_id,
        "sourceCode": source,
        "engine": "pyodide",
        "durationMs": active_elapsed_ms(),
        "flowchart": flowchart,
        "snapshots": snapshots,
        "consoleEntries": console_entries,
        "compactSnapshots": True,
    }
    if final_error is not None:
        result["finalError"] = final_error
    if function_run_summary is not None:
        result["functionRun"] = function_run_summary

    return json.dumps(result, ensure_ascii=False)
`;
