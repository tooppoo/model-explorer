import com.google.gson.GsonBuilder;
import edu.mit.csail.sdg.alloy4.A4Reporter;
import edu.mit.csail.sdg.alloy4.Err;
import edu.mit.csail.sdg.alloy4.Pos;
import edu.mit.csail.sdg.ast.Command;
import edu.mit.csail.sdg.ast.Decl;
import edu.mit.csail.sdg.ast.Expr;
import edu.mit.csail.sdg.ast.ExprUnary;
import edu.mit.csail.sdg.ast.ExprVar;
import edu.mit.csail.sdg.ast.Func;
import edu.mit.csail.sdg.ast.Sig;
import edu.mit.csail.sdg.ast.VisitQuery;
import edu.mit.csail.sdg.parser.CompModule;
import edu.mit.csail.sdg.parser.CompUtil;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Prints the structure of one Alloy file, as Alloy's own parser resolves it, as JSON on stdout.
 *
 * <p>Run with Alloy's jar on the class path: {@code java -cp org.alloytools.alloy.dist.jar AlloyStructure.java <file.als>}.
 * It reports what the file declares and leaves every judgement (what the explorer can show) to the generator.
 * Lines are 1-based. A syntax or type error goes to stderr with exit code 1.
 */
public final class AlloyStructure {
  private static final String THIS = "this/";

  public static void main(String[] args) throws Exception {
    if (args.length != 1) {
      System.err.println("usage: AlloyStructure <file.als>");
      System.exit(2);
    }
    CompModule module;
    try {
      module = CompUtil.parseEverything_fromFile(A4Reporter.NOP, null, args[0]);
    } catch (Err e) {
      System.err.println(e.pos != null && e.pos.y > 0 ? "line " + e.pos.y + ": " + e.msg : e.msg);
      System.exit(1);
      return;
    }
    PrintStream out = new PrintStream(System.out, true, StandardCharsets.UTF_8);
    out.println(new GsonBuilder().serializeNulls().create().toJson(describe(module)));
  }

  static Map<String, Object> describe(CompModule m) throws Err {
    Map<String, Object> out = new LinkedHashMap<>();
    // Without a `module` line Alloy names the module "unknown" and gives it an empty position at the file start.
    Pos header = m.pos();
    boolean declared = header != null && (header.y2 > header.y || header.x2 > header.x);
    out.put("moduleName", declared ? m.getModuleName() : null);
    // Implicit opens (util/integer, and the ordering behind `enum`) have no position.
    out.put("opens", m.getOpens().stream()
        .filter(o -> o.pos != null && o.pos != Pos.UNKNOWN)
        .map(o -> Map.of("name", o.filename, "line", o.pos.y))
        .toList());
    List<Object> lets = new ArrayList<>();
    for (var x : m.getAllMacros()) lets.add(Map.of("line", x.pos.y));
    out.put("lets", lets);

    List<Object> sigs = new ArrayList<>();
    List<Object> fields = new ArrayList<>();
    for (Sig s : m.getAllSigs()) {
      Map<String, Object> sig = new LinkedHashMap<>();
      sig.put("name", name(s.label));
      sig.put("abstract", s.isAbstract != null);
      sig.put("multiplicity", s.isOne != null ? "one" : s.isLone != null ? "lone" : s.isSome != null ? "some" : "set");
      Sig parent = s instanceof Sig.PrimSig p ? p.parent : null;
      sig.put("parent", parent == null || parent == Sig.UNIV ? null : name(parent.label));
      sig.put("subset", s instanceof Sig.SubsetSig);
      sig.put("variable", s.isVariable != null);
      sig.put("enum", s.isEnum != null || s.isEnumMember());
      sig.put("signatureFacts", s.getFacts().size());
      sig.put("span", span(s.pos));
      sigs.add(sig);
      for (Decl d : s.getFieldDecls()) {
        // `f: B` is `f: one B`; the declared type is the operand of the multiplicity.
        Expr type = d.expr;
        String multiplicity = null;
        if (type instanceof ExprUnary u && MULTIPLICITY.containsKey(u.op)) {
          multiplicity = MULTIPLICITY.get(u.op);
          type = u.sub;
        }
        Sig target = unwrap(type) instanceof Sig t ? t : null;
        for (var n : d.names) {
          Sig.Field f = (Sig.Field) n;
          Map<String, Object> field = new LinkedHashMap<>();
          field.put("owner", name(s.label));
          field.put("name", f.label);
          field.put("multiplicity", multiplicity);
          field.put("to", target == null ? null : name(target.label));
          field.put("type", d.expr.toString());
          field.put("variable", f.isVariable != null);
          field.put("span", span(f.pos));
          fields.add(field);
        }
      }
    }
    out.put("sigs", sigs);
    out.put("fields", fields);

    // `run {...}` and `check {...}` declare a pred or assert named `run$n` or `check$n`; names cannot contain `$`,
    // so those are not paragraphs of the file. An unnamed fact is named `fact$n`.
    List<Object> paragraphs = new ArrayList<>();
    for (var fact : m.getAllFacts()) {
      paragraphs.add(paragraph("fact", fact.a.contains("$") ? null : fact.a, fact.b.span(), references(fact.b)));
    }
    for (Func f : m.getAllFunc()) {
      if (f.label.contains("$")) continue;
      List<Expr> parts = new ArrayList<>();
      for (Decl d : f.decls) parts.add(d.expr);
      parts.add(f.returnDecl);
      parts.add(f.getBody());
      paragraphs.add(paragraph(f.isPred ? "pred" : "fun", name(f.label), f.pos, references(parts.toArray(Expr[]::new))));
    }
    for (var a : m.getAllAssertions()) {
      if (a.label.contains("$")) continue;
      paragraphs.add(paragraph("assert", name(a.label), a.pos, references(a.expr)));
    }
    paragraphs.sort((x, y) -> Integer.compare(startLine(x), startLine(y)));
    out.put("paragraphs", paragraphs);

    List<Object> commands = new ArrayList<>();
    for (Command c : m.getAllCommands()) {
      Map<String, Object> command = new LinkedHashMap<>();
      command.put("kind", c.check ? "check" : "run");
      command.put("name", c.label);
      // A command on a named pred or assert refers to it by name; one on a block has the block as its formula.
      command.put("target", c.nameExpr instanceof ExprVar v ? v.label : null);
      command.put("expect", c.expects < 0 ? null : c.expects);
      command.put("span", span(c.pos));
      commands.add(command);
    }
    out.put("commands", commands);
    return out;
  }

  private static final Map<ExprUnary.Op, String> MULTIPLICITY = Map.of(
      ExprUnary.Op.ONEOF, "one", ExprUnary.Op.LONEOF, "lone", ExprUnary.Op.SOMEOF, "some", ExprUnary.Op.SETOF, "set");

  /** Signatures and fields the expressions mention after name resolution, in order of first mention. */
  private static List<Object> references(Expr... exprs) throws Err {
    Set<String> sigs = new LinkedHashSet<>();
    Set<List<String>> fields = new LinkedHashSet<>();
    VisitQuery<Object> visitor = new VisitQuery<>() {
      @Override
      public Object visit(Sig x) {
        if (!x.builtin) sigs.add(name(x.label));
        return null;
      }

      @Override
      public Object visit(Sig.Field x) {
        fields.add(List.of(name(x.sig.label), x.label));
        return null;
      }
    };
    for (Expr e : exprs) if (e != null) visitor.visitThis(e);
    List<Object> out = new ArrayList<>();
    for (String s : sigs) out.add(Map.of("sig", s));
    for (List<String> f : fields) out.add(Map.of("owner", f.get(0), "field", f.get(1)));
    return out;
  }

  private static Map<String, Object> paragraph(String kind, String name, Pos pos, List<Object> references) {
    Map<String, Object> p = new LinkedHashMap<>();
    p.put("kind", kind);
    p.put("name", name);
    p.put("span", span(pos));
    p.put("references", references);
    return p;
  }

  @SuppressWarnings("unchecked")
  private static int startLine(Object paragraph) {
    return (Integer) ((Map<String, Object>) ((Map<String, Object>) paragraph).get("span")).get("startLine");
  }

  private static Expr unwrap(Expr e) {
    while (e instanceof ExprUnary u && u.op == ExprUnary.Op.NOOP) e = u.sub;
    return e;
  }

  private static String name(String label) {
    return label.startsWith(THIS) ? label.substring(THIS.length()) : label;
  }

  private static Map<String, Integer> span(Pos pos) {
    Map<String, Integer> span = new LinkedHashMap<>();
    span.put("startLine", pos.y);
    span.put("endLine", pos.y2);
    return span;
  }
}
