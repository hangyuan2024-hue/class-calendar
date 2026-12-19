// CodeMirror 6 打包入口（改完运行 code/run/src/build.sh）
import { EditorState, Compartment, EditorSelection } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars, rectangularSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, insertNewlineAndIndent, undo, redo, cursorCharLeft, cursorCharRight, indentMore } from "@codemirror/commands";
import { syntaxHighlighting, HighlightStyle, indentUnit, bracketMatching, indentOnInput, foldGutter, foldKeymap } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, completeFromList, snippetCompletion, completeAnyWord } from "@codemirror/autocomplete";
import { setDiagnostics, lintGutter, forceLinting } from "@codemirror/lint";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { cpp } from "@codemirror/lang-cpp";
import { python } from "@codemirror/lang-python";
import { tags as t } from "@lezer/highlight";

const hl = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.modifier, t.operatorKeyword], class: "k-kw" }, { tag: [t.typeName, t.standard(t.typeName), t.className], class: "k-ty" },
  { tag: [t.string, t.character, t.special(t.string)], class: "k-st" }, { tag: [t.number, t.bool, t.null], class: "k-nu" }, { tag: [t.comment], class: "k-co" },
  { tag: [t.processingInstruction, t.meta, t.macroName], class: "k-pp" }, { tag: [t.function(t.variableName), t.function(t.definition(t.variableName)), t.function(t.propertyName)], class: "k-fn" },
  { tag: [t.escape], class: "k-es" },
]);
const s = (tpl, label, detail) => snippetCompletion(tpl, { label, detail, type: "keyword", boost: 2 });
const fn = (xs) => xs.split(" ").map((label) => ({ label, type: "function" }));
const C = [
  s("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}", "for", "循环"), s("while (${条件}) {\n\t${}\n}", "while", "循环"), s("if (${条件}) {\n\t${}\n}", "if", "判断"), s("if (${条件}) {\n\t${}\n} else {\n\t${}\n}", "ifelse", "判断"),
  s("switch (${n}) {\n\tcase ${1}:\n\t\t${}\n\t\tbreak;\n\tdefault:\n\t\tbreak;\n}", "switch", "多选一"), s("printf(\"${%d}\\n\", ${n});", "printf", "打印"), s("scanf(\"${%d}\", &${n});", "scanf", "读输入"),
  s("#include <${stdio.h}>", "#include", "头文件"), s("struct ${Name} {\n\t${int x};\n};", "struct", "结构体"), s("int main(void) {\n\t${}\n\treturn 0;\n}", "main", "主函数"),
  ...fn("strlen strcpy strcat strcmp malloc free calloc realloc sqrt pow abs fabs getchar putchar puts fgets sprintf sscanf memset memcpy rand srand time exit fopen fclose fprintf fscanf isdigit isalpha toupper tolower qsort"),
  ..."int char float double long short unsigned void return break continue const static sizeof typedef enum union NULL".split(" ").map((label) => ({ label, type: "keyword" })),
];
const CPP = [...C, s("cout << ${x} << endl;", "cout", "打印"), s("cin >> ${x};", "cin", "读输入"), s("using namespace std;", "using namespace std;"), s("for (auto &${x} : ${v}) {\n\t${}\n}", "forauto", "遍历"), s("sort(${v}.begin(), ${v}.end());", "sort", "排序"),
  s("class ${Name} {\npublic:\n\t${}\n};", "class", "类"), ...fn("vector string map set unordered_map unordered_set queue stack priority_queue deque pair make_pair push_back size begin end max min swap reverse getline to_string stoi lower_bound upper_bound accumulate unique_ptr make_unique"),
  ..."auto bool true false nullptr new delete public private protected virtual override template typename try catch throw namespace constexpr".split(" ").map((label) => ({ label, type: "keyword" }))];

export function createEditor({ parent, doc, lang, onChange, onRun, onFocus }) {
  const L = new Compartment(), W = new Compartment();
  const langExt = (id) => id === "python" ? [python(), indentUnit.of("    ")] : [cpp(), indentUnit.of("    "), EditorState.languageData.of(() => [{ autocomplete: completeFromList(id === "cpp" ? CPP : C) }, { autocomplete: completeAnyWord }])];
  const ext = [
    lineNumbers(), highlightSpecialChars(), history(), drawSelection(), EditorState.allowMultipleSelections.of(true), indentOnInput(), bracketMatching(), closeBrackets(), rectangularSelection(),
    autocompletion({ icons: false, maxRenderedOptions: 24, activateOnTypingDelay: 120 }), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), syntaxHighlighting(hl), EditorState.tabSize.of(4),
    keymap.of([{ key: "F5", run: () => (onRun(), true), preventDefault: true }, { key: "Mod-Enter", run: () => (onRun(), true) }, { key: "Mod-s", run: () => true, preventDefault: true },
      ...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
    EditorView.contentAttributes.of({ autocapitalize: "off", autocorrect: "off", spellcheck: "false", "aria-label": "代码", "data-gramm": "false" }),
    EditorView.updateListener.of((u) => { if (u.docChanged) onChange(u.state.doc.toString()); if (u.focusChanged) onFocus(u.view.hasFocus); }),
    L.of(langExt(lang)), W.of([]),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc, extensions: ext }) });
  const pos = (line, col) => { const d = view.state.doc, l = d.line(Math.max(1, Math.min(line, d.lines))); return Math.min(l.from + Math.max(0, (col || 1) - 1), l.to); };
  return {
    view, get: () => view.state.doc.toString(),
    set(text, id) { view.setState(EditorState.create({ doc: text, extensions: ext })); if (id) view.dispatch({ effects: L.reconfigure(langExt(id)) }); },
    lang(id) { view.dispatch({ effects: L.reconfigure(langExt(id)) }); },
    wrap(on) { view.dispatch({ effects: W.reconfigure(on ? EditorView.lineWrapping : []) }); },
    focus: () => view.focus(), blur: () => view.contentDOM.blur(), undo: () => undo(view), redo: () => redo(view),
    left: () => cursorCharLeft(view), right: () => cursorCharRight(view), tab: () => indentMore(view), enter: () => insertNewlineAndIndent(view),
    insert(a, b = "") { view.dispatch(view.state.changeByRange((r) => ({ changes: [{ from: r.from, insert: a }, { from: r.to, insert: b }], range: EditorSelection.range(r.from + a.length, r.to + a.length) })), { userEvent: "input.type", scrollIntoView: true }); },
    goto(line, col, focus = true) { const p = pos(line, col); view.dispatch({ selection: { anchor: p }, effects: EditorView.scrollIntoView(p, { y: "center" }) }); if (focus) view.focus(); },
    replace(l1, c1, l2, c2, text) { view.dispatch({ changes: { from: pos(l1, c1), to: pos(l2, c2), insert: text }, userEvent: "input" }); },
    marks(list) {
      const d = view.state.doc;
      view.dispatch(setDiagnostics(view.state, list.filter((x) => x.line > 0 && x.line <= d.lines).map((x) => { const l = d.line(x.line); let from = Math.min(l.from + Math.max(0, (x.col || 1) - 1), l.to), to = from; const m = /^[\w\u4e00-\u9fff]+|^./.exec(l.text.slice(from - l.from)); to = m ? from + m[0].length : from; if (from === to && from > l.from) from--; return { from, to, severity: x.severity, message: x.hint || x.message }; })));
    },
  };
}
