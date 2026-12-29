import 'package:flutter/material.dart';

/// The SpendLog design system (docs/design-system.md, Dec 2026 redesign).
///
/// Three looks share one set of tokens: Pop (the default), Night and Clean.
/// A look is a [DsColors] palette plus a display face for headings and figures.
///
/// Token names mirror the CSS custom properties so design and code read the
/// same: `bg` is `--bg`, `tx2` is `--tx2`, `acSoft` is `--ac-soft`. Widgets
/// read them with `context.c`, so light and dark are one code path.
///
/// The rules the tokens encode:
/// - spending is drawn in ink (`tx`), never red; money in is `good`;
///   transfers, card bills and anything not counted are `tx3`;
/// - red (`crit`) only marks a problem: over a limit, a mismatch, a
///   connection that stopped;
/// - cards are flat: `sf` with a 1 px `ln` border and no shadow.
@immutable
class DsColors extends ThemeExtension<DsColors> {
  const DsColors({
    required this.canvas,
    required this.bg,
    required this.sf,
    required this.sf2,
    required this.sunk,
    required this.ln,
    required this.ln2,
    required this.tx,
    required this.tx2,
    required this.tx3,
    required this.ac,
    required this.acTx,
    required this.acSoft,
    required this.acLine,
    required this.acFill,
    required this.acFillTx,
    required this.hi,
    required this.hiTx,
    required this.hero,
    required this.heroTx,
    required this.heroSub,
    required this.heroNum,
    required this.heroTrack,
    required this.display,
    required this.good,
    required this.goodSoft,
    required this.warn,
    required this.warnFill,
    required this.warnSoft,
    required this.crit,
    required this.critFill,
    required this.critSoft,
    required this.hatch,
    required this.scrim,
    required this.chart,
  });

  /// Outermost backdrop (letterbox behind the app).
  final Color canvas;

  /// Page / scaffold background and the app bar.
  final Color bg;

  /// Surface: cards, sheets, inputs, dialogs.
  final Color sf;

  /// Raised-subtle surface: inner tiles, day-header strips, footers,
  /// read-only inputs.
  final Color sf2;

  /// Recessed: bar tracks, segmented track, skeletons, neutral tiles and badges.
  final Color sunk;

  /// Hairline: card borders and row dividers.
  final Color ln;

  /// Strong line: input, chip and secondary-button borders, dashed
  /// placeholders, disabled icons.
  final Color ln2;

  /// Primary ink: headings, figures, money out, spent segments, selected chips.
  final Color tx;

  /// Secondary text: labels, body copy.
  final Color tx2;

  /// Tertiary text: meta lines, hints, placeholders, not-counted amounts.
  final Color tx3;

  /// Accent as ink: links, active nav, focus, "today", accent icons and text.
  /// Always readable on [bg] and [sf]. Filled controls use [acFill] instead.
  final Color ac;

  /// Text and icons on [ac].
  final Color acTx;

  /// Accent tint: active nav, info callouts, selected rows, accent tiles.
  final Color acSoft;

  /// Accent hairline: the inset ring on a selected list item.
  final Color acLine;

  /// The brand fill: primary buttons, the raised Play tab, switches. Text and
  /// icons on it are [acFillTx]. In Pop it is brighter than [ac], which has to
  /// stay readable as text.
  final Color acFill, acFillTx;

  /// Highlight: tags, the streak flame, the logo plate. Text on it is [hiTx].
  final Color hi, hiTx;

  /// The hero card: the big "safe to spend" surface. [heroTx] is its text,
  /// [heroSub] its quieter text, [heroNum] the big figure and filled bars,
  /// [heroTrack] the empty part of a bar.
  final Color hero, heroTx, heroSub, heroNum, heroTrack;

  /// Display face for headings and big figures; the body face is [Ds.sans].
  final String display;

  final Color good, goodSoft;

  /// Attention text (readable amber-brown); [warnFill] is for dots and bars.
  final Color warn, warnFill, warnSoft;

  /// Critical text; [critFill] is for count badges, over-limit bars, dots.
  final Color crit, critFill, critSoft;

  /// Stripe colour of the "promised / committed" hatching.
  final Color hatch;

  /// Modal backdrop.
  final Color scrim;

  /// Chart palette in series order: c1..c5, then "other" (always last).
  final List<Color> chart;

  Color get moneyOut => tx;
  Color get moneyIn => good;
  Color get moneyNeutral => tx3;

  bool get isDark => bg.computeLuminance() < 0.2;

  /// Pop, the default: tangerine and sunshine yellow on a warm white.
  static const pop = DsColors(
    canvas: Color(0xFFF6E9DC),
    bg: Color(0xFFFFF8F2),
    sf: Color(0xFFFFFFFF),
    sf2: Color(0xFFFFF6EE),
    sunk: Color(0xFFFFEEDF),
    ln: Color(0xFFF2DCCB),
    ln2: Color(0xFFDDBFA8),
    tx: Color(0xFF1F1410),
    tx2: Color(0xFF5E4A3F),
    tx3: Color(0xFF7D6659),
    ac: Color(0xFFB93D08),
    acTx: Color(0xFFFFFFFF),
    acSoft: Color(0xFFFFEEDF),
    acLine: Color(0xFFFFC49A),
    acFill: Color(0xFFFF7A1A),
    acFillTx: Color(0xFF1F1410),
    hi: Color(0xFFFFD43B),
    hiTx: Color(0xFF1F1410),
    hero: Color(0xFFFF7A1A),
    heroTx: Color(0xFF1F1410),
    heroSub: Color(0xFF4A2410),
    heroNum: Color(0xFF1F1410),
    heroTrack: Color(0x2E1F1410), // rgba(31,20,16,.18)
    display: 'Baloo 2',
    good: Color(0xFF0B7A4B),
    goodSoft: Color(0xFFDDF3E6),
    warn: Color(0xFF8F5200),
    warnFill: Color(0xFFE39A2E),
    warnSoft: Color(0xFFFFF1CC),
    crit: Color(0xFFB3261E),
    critFill: Color(0xFFD9473E),
    critSoft: Color(0xFFFBE5E2),
    hatch: Color(0xFFDDBFA8),
    scrim: Color(0x731F1410), // rgba(31,20,16,.45)
    chart: [
      Color(0xFFFF7A1A),
      Color(0xFFE0468A),
      Color(0xFF2F8A7A),
      Color(0xFF2C7BE5),
      Color(0xFFC99A00),
      Color(0xFFA39187),
    ],
  );

  /// Night: slate with sky blue and a soft peach.
  static const night = DsColors(
    canvas: Color(0xFF080B0E),
    bg: Color(0xFF0F1318),
    sf: Color(0xFF171D25),
    sf2: Color(0xFF1C232D),
    sunk: Color(0xFF0A0D11),
    ln: Color(0xFF303A47),
    ln2: Color(0xFF445061),
    tx: Color(0xFFF1F5F9),
    tx2: Color(0xFFB6C2CF),
    tx3: Color(0xFF94A3B3),
    ac: Color(0xFF7CB7FF),
    acTx: Color(0xFF0F1318),
    acSoft: Color(0xFF1B2B40),
    acLine: Color(0xFF2F4A6B),
    acFill: Color(0xFF7CB7FF),
    acFillTx: Color(0xFF0F1318),
    hi: Color(0xFFFFB59E),
    hiTx: Color(0xFF0F1318),
    hero: Color(0xFF1B2634),
    heroTx: Color(0xFFF1F5F9),
    heroSub: Color(0xFFA7B4C2),
    heroNum: Color(0xFF7CB7FF),
    heroTrack: Color(0x29FFFFFF), // rgba(255,255,255,.16)
    display: 'Sora',
    good: Color(0xFF5ED9A0),
    goodSoft: Color(0xFF12291D),
    warn: Color(0xFFF2B661),
    warnFill: Color(0xFFE9A240),
    warnSoft: Color(0xFF2E2312),
    crit: Color(0xFFFF8A80),
    critFill: Color(0xFFE45B50),
    critSoft: Color(0xFF341A19),
    hatch: Color(0xFF4A5565),
    scrim: Color(0x99000000), // rgba(0,0,0,.6)
    chart: [
      Color(0xFF7CB7FF),
      Color(0xFFFFB59E),
      Color(0xFF5ED9A0),
      Color(0xFFF2B661),
      Color(0xFFE58FB1),
      Color(0xFF8A95A3),
    ],
  );

  /// Clean: coral and blush on white.
  static const clean = DsColors(
    canvas: Color(0xFFEEEEF2),
    bg: Color(0xFFFFFFFF),
    sf: Color(0xFFFFFFFF),
    sf2: Color(0xFFF8F8FA),
    sunk: Color(0xFFF3F3F6),
    ln: Color(0xFFE3E3E9),
    ln2: Color(0xFFC9C9D2),
    tx: Color(0xFF121216),
    tx2: Color(0xFF4A4B54),
    tx3: Color(0xFF666772),
    // A shade deeper than the fill, so it reads as text on the blush tint too.
    ac: Color(0xFFC81E3A),
    acTx: Color(0xFFFFFFFF),
    acSoft: Color(0xFFFFE1E6),
    acLine: Color(0xFFF6A9B5),
    acFill: Color(0xFFD92B45),
    acFillTx: Color(0xFFFFFFFF),
    hi: Color(0xFFFFE1E6),
    hiTx: Color(0xFF8E1228),
    hero: Color(0xFFD92B45),
    heroTx: Color(0xFFFFFFFF),
    heroSub: Color(0xFFFFFFFF),
    heroNum: Color(0xFFFFFFFF),
    heroTrack: Color(0x33121216), // rgba(18,18,22,.2): text on it has to stay readable
    display: 'Plus Jakarta Sans',
    good: Color(0xFF0B7A4B),
    goodSoft: Color(0xFFE1F0E6),
    warn: Color(0xFF8F5200),
    warnFill: Color(0xFFE39A2E),
    warnSoft: Color(0xFFFBEED6),
    // Deeper than the coral accent, so a problem never reads as a button.
    crit: Color(0xFFA31515),
    critFill: Color(0xFFC62828),
    critSoft: Color(0xFFFBE5E2),
    hatch: Color(0xFFC9C9D2),
    scrim: Color(0x6B121216), // rgba(18,18,22,.42)
    chart: [
      Color(0xFFD92B45),
      Color(0xFFFF7A3D),
      Color(0xFF2F8A7A),
      Color(0xFF2C7BE5),
      Color(0xFFC99A00),
      Color(0xFF9A9AA5),
    ],
  );

  /// The light and dark of the old two-theme set-up, kept as names for the
  /// places and tests that ask for a brightness.
  static const light = pop;
  static const dark = night;

  /// The palette for whatever sits on the hero card: ink, labels, tracks and
  /// the "today" tick are the hero's own, so widgets that read `context.c`
  /// draw correctly there without knowing where they are.
  DsColors get onHero => DsColors(
        canvas: canvas,
        bg: hero,
        sf: hero,
        sf2: hero,
        sunk: heroTrack,
        ln: heroTrack,
        ln2: heroSub,
        tx: heroNum,
        tx2: heroSub,
        tx3: heroSub,
        ac: heroTx,
        acTx: hero,
        acSoft: heroTrack,
        acLine: heroTrack,
        acFill: heroTx,
        acFillTx: hero,
        hi: heroTx,
        hiTx: hero,
        hero: hero,
        heroTx: heroTx,
        heroSub: heroSub,
        heroNum: heroNum,
        heroTrack: heroTrack,
        display: display,
        good: heroTx,
        goodSoft: heroTrack,
        warn: heroTx,
        warnFill: heroTx,
        warnSoft: heroTrack,
        crit: heroTx,
        critFill: heroTx,
        critSoft: heroTrack,
        hatch: heroSub,
        scrim: scrim,
        chart: chart,
      );

  /// Small lift: segmented thumb, card faces. In dark it is a faint hairline.
  List<BoxShadow> get shadow => isDark
      ? const [BoxShadow(color: Color(0x05FFFFFF), spreadRadius: 1)]
      : const [
          BoxShadow(color: Color(0x0F18191D), offset: Offset(0, 1), blurRadius: 2),
          BoxShadow(color: Color(0x0D18191D), offset: Offset(0, 2), blurRadius: 8),
        ];

  /// Floating: toast, dialog, menus.
  List<BoxShadow> get shadow2 => isDark
      ? const [BoxShadow(color: Color(0x99000000), offset: Offset(0, 16), blurRadius: 40)]
      : const [BoxShadow(color: Color(0x2E18191D), offset: Offset(0, 16), blurRadius: 40)];

  @override
  DsColors copyWith({Color? ac, Color? acTx, Color? acSoft, Color? acLine, List<Color>? chart}) => DsColors(
        canvas: canvas,
        bg: bg,
        sf: sf,
        sf2: sf2,
        sunk: sunk,
        ln: ln,
        ln2: ln2,
        tx: tx,
        tx2: tx2,
        tx3: tx3,
        ac: ac ?? this.ac,
        acTx: acTx ?? this.acTx,
        acSoft: acSoft ?? this.acSoft,
        acLine: acLine ?? this.acLine,
        acFill: acFill,
        acFillTx: acFillTx,
        hi: hi,
        hiTx: hiTx,
        hero: hero,
        heroTx: heroTx,
        heroSub: heroSub,
        heroNum: heroNum,
        heroTrack: heroTrack,
        display: display,
        good: good,
        goodSoft: goodSoft,
        warn: warn,
        warnFill: warnFill,
        warnSoft: warnSoft,
        crit: crit,
        critFill: critFill,
        critSoft: critSoft,
        hatch: hatch,
        scrim: scrim,
        chart: chart ?? this.chart,
      );

  @override
  DsColors lerp(ThemeExtension<DsColors>? other, double t) {
    if (other is! DsColors) return this;
    Color l(Color a, Color b) => Color.lerp(a, b, t)!;
    return DsColors(
      canvas: l(canvas, other.canvas),
      bg: l(bg, other.bg),
      sf: l(sf, other.sf),
      sf2: l(sf2, other.sf2),
      sunk: l(sunk, other.sunk),
      ln: l(ln, other.ln),
      ln2: l(ln2, other.ln2),
      tx: l(tx, other.tx),
      tx2: l(tx2, other.tx2),
      tx3: l(tx3, other.tx3),
      ac: l(ac, other.ac),
      acTx: l(acTx, other.acTx),
      acSoft: l(acSoft, other.acSoft),
      acLine: l(acLine, other.acLine),
      acFill: l(acFill, other.acFill),
      acFillTx: l(acFillTx, other.acFillTx),
      hi: l(hi, other.hi),
      hiTx: l(hiTx, other.hiTx),
      hero: l(hero, other.hero),
      heroTx: l(heroTx, other.heroTx),
      heroSub: l(heroSub, other.heroSub),
      heroNum: l(heroNum, other.heroNum),
      heroTrack: l(heroTrack, other.heroTrack),
      display: t < 0.5 ? display : other.display,
      good: l(good, other.good),
      goodSoft: l(goodSoft, other.goodSoft),
      warn: l(warn, other.warn),
      warnFill: l(warnFill, other.warnFill),
      warnSoft: l(warnSoft, other.warnSoft),
      crit: l(crit, other.crit),
      critFill: l(critFill, other.critFill),
      critSoft: l(critSoft, other.critSoft),
      hatch: l(hatch, other.hatch),
      scrim: l(scrim, other.scrim),
      chart: [for (var i = 0; i < chart.length; i++) l(chart[i], other.chart[i])],
    );
  }
}

extension SpendTheme on BuildContext {
  /// The active palette. Widgets use `context.c.tx` and so on.
  DsColors get c => Theme.of(this).extension<DsColors>() ?? DsColors.pop;
}

/// Spacing, radii and durations, which don't vary by theme.
abstract final class Ds {
  static const s2 = 2.0, s4 = 4.0, s6 = 6.0, s8 = 8.0, s10 = 10.0, s12 = 12.0;
  static const s14 = 14.0, s16 = 16.0, s20 = 20.0, s24 = 24.0, s32 = 32.0;

  /// 6 px meters (3), badges (6), inputs and icon tiles (12), buttons and
  /// callouts (14), cards (20), card faces (20), dialogs and sheets (26).
  static const rXs = 3.0, rSm = 6.0, rMd = 12.0, rLg = 14.0, rXl = 20.0, r2xl = 20.0, r3xl = 26.0;

  /// Phones get 16 px side padding; content always spans the width.
  static const pagePadPhone = 16.0, pagePadTablet = 24.0, pagePadDesktop = 32.0;

  static const durFast = Duration(milliseconds: 120);
  static const dur = Duration(milliseconds: 200);
  static const durSlow = Duration(milliseconds: 280);
  static const ease = Cubic(.2, 0, 0, 1);

  /// Tabular lining figures: every number in the app.
  static const tabular = [FontFeature.tabularFigures(), FontFeature.liningFigures()];

  static const sans = 'Plus Jakarta Sans';
  static const mono = 'IBM Plex Mono';
}

/// Amounts and anything else that lines up in a column: tabular lining
/// figures in the UI face (Plex Sans). Not monospace — that is [kMono].
const TextStyle kNum = TextStyle(fontFamily: Ds.sans, fontFamilyFallback: [Ds.sans], fontFeatures: Ds.tabular);

/// Machine strings only: card numbers, UPI refs, raw bank merchant strings,
/// revealed passwords and keys, file names.
const TextStyle kMono = TextStyle(
  fontFamily: Ds.mono,
  fontFamilyFallback: ['monospace'],
  fontFeatures: Ds.tabular,
);

/// Category appearance is defined once on the server; both clients read
/// `category.icon`. The web resolves these ids against an SVG sprite, so
/// this maps the same ids onto Material icons (the design set has no
/// food, car or basket glyphs).
IconData categoryIcon(String? id) {
  switch (id) {
    case 'ic-food':
      return Icons.restaurant_outlined;
    case 'ic-basket':
      return Icons.shopping_basket_outlined;
    case 'ic-car':
      return Icons.directions_car_outlined;
    case 'ic-bag':
      return Icons.shopping_bag_outlined;
    case 'ic-bolt':
      return Icons.bolt_outlined;
    case 'ic-play':
      return Icons.play_circle_outline;
    case 'ic-health':
      return Icons.favorite_border;
    case 'ic-home':
      return Icons.home_outlined;
    case 'ic-percent':
      return Icons.percent_outlined;
    case 'ic-trend':
      return Icons.trending_up;
    case 'ic-wallet':
      return Icons.account_balance_wallet_outlined;
    case 'ic-people':
      return Icons.people_outline;
    case 'ic-dots':
      return Icons.more_horiz;
    default:
      return Icons.label_outline;
  }
}

/// Parses the "#RRGGBB" the server stores for each category.
Color parseHexColor(String? hex, {Color fallback = const Color(0xFF8A8780)}) {
  if (hex == null) return fallback;
  final cleaned = hex.replaceFirst('#', '');
  if (cleaned.length != 6) return fallback;
  final value = int.tryParse(cleaned, radix: 16);
  return value == null ? fallback : Color(0xFF000000 | value);
}

/// The type scale (§4.2). Every style carries tabular figures, so a number
/// lines up wherever it lands.
TextTheme dsTextTheme(Color tx, Color tx2, {String display = Ds.sans}) {
  TextStyle s(double size, double lh, FontWeight w, {double em = 0, Color? c, bool head = false}) => TextStyle(
        fontFamily: head ? display : Ds.sans,
        fontFamilyFallback: head ? const [Ds.sans] : null,
        fontSize: size,
        height: lh / size,
        fontWeight: w,
        letterSpacing: em * size,
        color: c ?? tx,
        fontFeatures: Ds.tabular,
      );
  return TextTheme(
    displayLarge: s(44, 52, FontWeight.w800, em: -0.01, head: true), // hero money
    displayMedium: s(40, 48, FontWeight.w800, em: -0.01, head: true),
    displaySmall: s(34, 40, FontWeight.w800, em: -0.01, head: true), // big figure; phone hero
    headlineLarge: s(28, 34, FontWeight.w800, head: true),
    headlineMedium: s(26, 32, FontWeight.w800, head: true),
    headlineSmall: s(22, 28, FontWeight.w800, head: true), // page title, stat value
    titleLarge: s(19, 26, FontWeight.w800, head: true), // dialog / recommendation
    titleMedium: s(17, 24, FontWeight.w800, head: true), // section header
    titleSmall: s(15, 20, FontWeight.w700), // card / row title
    bodyLarge: s(15, 22, FontWeight.w400),
    bodyMedium: s(14, 20, FontWeight.w400),
    bodySmall: s(13, 18, FontWeight.w400, c: tx2),
    labelLarge: s(15, 20, FontWeight.w600), // buttons
    labelMedium: s(12, 16, FontWeight.w600, em: 0.02, c: tx2), // field labels, eyebrows
    labelSmall: s(11, 14, FontWeight.w600, c: tx2),
  );
}

/// The three looks, in the order Settings offers them.
enum DsLook {
  pop('Pop', 'Bold and playful', DsColors.pop),
  night('Night', 'Dark and calm', DsColors.night),
  clean('Clean', 'Light and social', DsColors.clean);

  const DsLook(this.label, this.blurb, this.colors);
  final String label, blurb;
  final DsColors colors;

  ThemeData get theme => dsTheme(colors, colors.isDark ? Brightness.dark : Brightness.light);
}

/// Pop for light and Night for dark: for the places that only know a brightness.
ThemeData buildTheme(Brightness brightness) => (brightness == Brightness.dark ? DsLook.night : DsLook.pop).theme;

/// A heading or big figure in the look's display face.
TextStyle dsDisplay(BuildContext context, double size, {FontWeight weight = FontWeight.w800, Color? color, double? height}) =>
    TextStyle(
      fontFamily: context.c.display,
      fontFamilyFallback: const [Ds.sans],
      fontSize: size,
      height: height ?? 1.12,
      fontWeight: weight,
      color: color ?? context.c.tx,
      fontFeatures: Ds.tabular,
    );

ThemeData dsTheme(DsColors c, Brightness b) {
  final scheme = ColorScheme(
    brightness: b,
    primary: c.ac,
    onPrimary: c.acTx,
    primaryContainer: c.acSoft,
    onPrimaryContainer: c.ac,
    secondary: c.tx,
    onSecondary: c.bg,
    secondaryContainer: c.sunk,
    onSecondaryContainer: c.tx,
    tertiary: c.good,
    onTertiary: c.sf,
    tertiaryContainer: c.goodSoft,
    onTertiaryContainer: c.good,
    error: c.crit,
    onError: c.sf,
    errorContainer: c.critSoft,
    onErrorContainer: c.crit,
    surface: c.sf,
    onSurface: c.tx,
    onSurfaceVariant: c.tx2,
    surfaceContainerLowest: c.sf,
    surfaceContainerLow: c.sf2,
    surfaceContainer: c.sf2,
    surfaceContainerHigh: c.sf2,
    surfaceContainerHighest: c.sunk,
    outline: c.ln2,
    outlineVariant: c.ln,
    inverseSurface: c.tx,
    onInverseSurface: c.bg,
    inversePrimary: c.acFill,
    shadow: const Color(0xFF18191D),
    scrim: c.scrim,
    surfaceTint: Colors.transparent,
  );
  final text = dsTextTheme(c.tx, c.tx2, display: c.display);
  final r10 = BorderRadius.circular(Ds.rMd);
  final r12 = BorderRadius.circular(Ds.rLg);
  final r14 = BorderRadius.circular(Ds.rXl);
  OutlineInputBorder ob(Color col, double w) =>
      OutlineInputBorder(borderRadius: r10, borderSide: BorderSide(color: col, width: w));
  final buttonText = text.labelLarge!.copyWith(fontSize: 14);

  return ThemeData(
    useMaterial3: true,
    brightness: b,
    colorScheme: scheme,
    scaffoldBackgroundColor: c.bg,
    canvasColor: c.bg,
    fontFamily: Ds.sans,
    textTheme: text,
    primaryTextTheme: text,
    extensions: <ThemeExtension<dynamic>>[c],
    splashFactory: InkRipple.splashFactory,
    dividerTheme: DividerThemeData(color: c.ln, thickness: 1, space: 1),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: c.ac,
      selectionColor: c.acLine,
      selectionHandleColor: c.ac,
    ),
    appBarTheme: AppBarTheme(
      backgroundColor: c.bg,
      foregroundColor: c.tx,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleSpacing: Ds.pagePadPhone,
      titleTextStyle: text.headlineSmall,
      iconTheme: IconThemeData(color: c.tx2, size: 22),
      actionsIconTheme: IconThemeData(color: c.tx2, size: 22),
      shape: Border(bottom: BorderSide(color: c.ln)),
    ),
    cardTheme: CardThemeData(
      color: c.sf,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: r14, side: BorderSide(color: c.ln)),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: c.acFill,
        foregroundColor: c.acFillTx,
        disabledBackgroundColor: c.sunk,
        disabledForegroundColor: c.tx3,
        minimumSize: const Size(64, 48),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        shape: RoundedRectangleBorder(borderRadius: r12),
        textStyle: text.labelLarge,
        elevation: 0,
      ),
    ),
    elevatedButtonTheme: ElevatedButtonThemeData(
      style: ElevatedButton.styleFrom(
        backgroundColor: c.acFill,
        foregroundColor: c.acFillTx,
        disabledBackgroundColor: c.sunk,
        disabledForegroundColor: c.tx3,
        minimumSize: const Size(64, 48),
        padding: const EdgeInsets.symmetric(horizontal: 20),
        shape: RoundedRectangleBorder(borderRadius: r12),
        textStyle: text.labelLarge,
        elevation: 0,
        shadowColor: Colors.transparent,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        backgroundColor: c.sf,
        foregroundColor: c.tx,
        disabledForegroundColor: c.tx3,
        side: BorderSide(color: c.ln2),
        minimumSize: const Size(64, 44),
        padding: const EdgeInsets.symmetric(horizontal: 16),
        shape: RoundedRectangleBorder(borderRadius: r12),
        textStyle: buttonText,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: c.ac,
        disabledForegroundColor: c.tx3,
        minimumSize: const Size(40, 40),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        shape: RoundedRectangleBorder(borderRadius: r12),
        textStyle: buttonText,
      ),
    ),
    iconButtonTheme: IconButtonThemeData(
      style: IconButton.styleFrom(
        foregroundColor: c.tx2,
        disabledForegroundColor: c.ln2,
        shape: const CircleBorder(),
      ),
    ),
    iconTheme: IconThemeData(color: c.tx2, size: 20),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: c.sf,
      isDense: false,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 15),
      hintStyle: text.bodyLarge!.copyWith(color: c.tx3),
      labelStyle: text.bodyLarge!.copyWith(color: c.tx2),
      floatingLabelStyle: text.labelMedium!.copyWith(color: c.ac),
      helperStyle: text.bodySmall!.copyWith(fontSize: 12, height: 16 / 12, color: c.tx3),
      errorStyle: text.bodySmall!.copyWith(fontSize: 12, height: 16 / 12, color: c.crit),
      prefixStyle: text.bodyLarge!.copyWith(color: c.tx2),
      suffixStyle: text.bodyMedium!.copyWith(color: c.tx3),
      border: ob(c.ln2, 1),
      enabledBorder: ob(c.ln2, 1),
      focusedBorder: ob(c.ac, 2),
      errorBorder: ob(c.crit, 2),
      focusedErrorBorder: ob(c.crit, 2),
      disabledBorder: ob(c.ln, 1),
      suffixIconColor: c.tx2,
      prefixIconColor: c.tx3,
    ),
    chipTheme: ChipThemeData(
      backgroundColor: c.sf,
      selectedColor: c.acFill,
      disabledColor: c.sunk,
      labelStyle: text.bodySmall!.copyWith(
        fontWeight: FontWeight.w500,
        color: WidgetStateColor.resolveWith((s) => s.contains(WidgetState.selected) ? c.acFillTx : c.tx),
      ),
      secondaryLabelStyle: text.bodySmall!.copyWith(fontWeight: FontWeight.w500, color: c.acFillTx),
      side: WidgetStateBorderSide.resolveWith(
        (s) => BorderSide(color: s.contains(WidgetState.selected) ? c.acFill : c.ln2),
      ),
      shape: const StadiumBorder(),
      showCheckmark: true,
      checkmarkColor: c.acFillTx,
      iconTheme: IconThemeData(color: c.tx2, size: 16),
      padding: const EdgeInsets.symmetric(horizontal: 6),
      labelPadding: const EdgeInsets.symmetric(horizontal: 6),
      elevation: 0,
      pressElevation: 0,
    ),
    segmentedButtonTheme: SegmentedButtonThemeData(
      style: SegmentedButton.styleFrom(
        backgroundColor: c.sunk,
        selectedBackgroundColor: c.sf,
        foregroundColor: c.tx2,
        selectedForegroundColor: c.tx,
        side: BorderSide(color: c.sunk, width: 2),
        shape: RoundedRectangleBorder(borderRadius: r12),
        textStyle: text.bodyMedium!.copyWith(fontWeight: FontWeight.w600),
      ),
    ),
    switchTheme: SwitchThemeData(
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.acFill : c.ln2),
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.acFillTx : c.sf),
      trackOutlineColor: const WidgetStatePropertyAll(Colors.transparent),
      thumbIcon: const WidgetStatePropertyAll(null),
    ),
    checkboxTheme: CheckboxThemeData(
      fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.acFill : c.sf),
      checkColor: WidgetStatePropertyAll(c.acFillTx),
      side: BorderSide(color: c.ln2, width: 1.5),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
    ),
    radioTheme: RadioThemeData(
      fillColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? c.ac : c.ln2),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: c.sf,
      surfaceTintColor: Colors.transparent,
      elevation: 0,
      shadowColor: Colors.transparent,
      barrierColor: c.scrim,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.r3xl)),
      titleTextStyle: text.titleLarge!.copyWith(height: 24 / 19),
      contentTextStyle: text.bodyLarge!.copyWith(color: c.tx2),
      insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
    ),
    bottomSheetTheme: BottomSheetThemeData(
      backgroundColor: c.sf,
      modalBackgroundColor: c.sf,
      surfaceTintColor: Colors.transparent,
      modalBarrierColor: c.scrim,
      elevation: 0,
      modalElevation: 0,
      dragHandleColor: c.ln2,
      dragHandleSize: const Size(36, 4),
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(Ds.r3xl))),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: c.tx,
      contentTextStyle: text.bodyMedium!.copyWith(color: c.bg),
      actionTextColor: c.bg,
      behavior: SnackBarBehavior.floating,
      insetPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      shape: RoundedRectangleBorder(borderRadius: r12),
      elevation: 0,
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: c.sf,
      indicatorColor: c.acSoft,
      indicatorShape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      height: 64,
      elevation: 0,
      surfaceTintColor: Colors.transparent,
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => text.labelMedium!.copyWith(letterSpacing: 0, color: s.contains(WidgetState.selected) ? c.ac : c.tx2),
      ),
      iconTheme: WidgetStateProperty.resolveWith(
        (s) => IconThemeData(size: 24, color: s.contains(WidgetState.selected) ? c.ac : c.tx2),
      ),
    ),
    tabBarTheme: TabBarThemeData(
      labelColor: c.tx,
      unselectedLabelColor: c.tx2,
      indicatorColor: c.ac,
      dividerColor: c.ln,
      labelStyle: text.bodyMedium!.copyWith(fontWeight: FontWeight.w600),
      unselectedLabelStyle: text.bodyMedium!.copyWith(fontWeight: FontWeight.w500),
    ),
    listTileTheme: ListTileThemeData(
      iconColor: c.tx2,
      textColor: c.tx,
      titleTextStyle: text.bodyLarge!.copyWith(fontWeight: FontWeight.w500, height: 20 / 15),
      subtitleTextStyle: text.bodySmall!.copyWith(color: c.tx3),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(
      color: c.ac,
      linearTrackColor: c.sunk,
      circularTrackColor: c.sunk,
      linearMinHeight: 6,
      borderRadius: BorderRadius.circular(3),
    ),
    tooltipTheme: TooltipThemeData(
      decoration: BoxDecoration(color: c.tx, borderRadius: BorderRadius.circular(Ds.rMd)),
      textStyle: text.bodySmall!.copyWith(color: c.bg),
    ),
    popupMenuTheme: PopupMenuThemeData(
      color: c.sf,
      surfaceTintColor: Colors.transparent,
      elevation: 6,
      shadowColor: const Color(0x6618191D),
      shape: RoundedRectangleBorder(borderRadius: r12, side: BorderSide(color: c.ln)),
      textStyle: text.bodyMedium,
    ),
    menuTheme: MenuThemeData(
      style: MenuStyle(
        backgroundColor: WidgetStatePropertyAll(c.sf),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: r12, side: BorderSide(color: c.ln))),
      ),
    ),
    dropdownMenuTheme: DropdownMenuThemeData(
      textStyle: text.bodyLarge,
      menuStyle: MenuStyle(
        backgroundColor: WidgetStatePropertyAll(c.sf),
        surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
        shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: r12, side: BorderSide(color: c.ln))),
      ),
    ),
    datePickerTheme: DatePickerThemeData(
      backgroundColor: c.sf,
      surfaceTintColor: Colors.transparent,
      headerBackgroundColor: c.sf,
      headerForegroundColor: c.tx,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.r3xl)),
      todayBorder: BorderSide(color: c.ac, width: 2),
    ),
    timePickerTheme: TimePickerThemeData(
      backgroundColor: c.sf,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.r3xl)),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: c.acFill,
      foregroundColor: c.acFillTx,
      elevation: 0,
      focusElevation: 0,
      hoverElevation: 0,
      highlightElevation: 0,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Ds.r2xl)),
      extendedTextStyle: text.labelLarge,
    ),
    expansionTileTheme: ExpansionTileThemeData(
      iconColor: c.tx2,
      collapsedIconColor: c.tx2,
      textColor: c.tx,
      collapsedTextColor: c.tx,
      shape: const Border(),
      collapsedShape: const Border(),
    ),
  );
}
