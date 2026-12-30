import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/models/deal_models.dart';
import 'package:spendlog/models/models.dart';
import 'package:spendlog/screens/perks_screen.dart';
import 'package:spendlog/services/deals_service.dart';
import 'package:spendlog/theme.dart';
import 'package:spendlog/widgets/deals/benefit_sheet.dart';
import 'package:spendlog/widgets/deals/deals_sections.dart';
import 'package:spendlog/widgets/deals/deals_strip.dart';

/// The Deals feed: what the server sends is what the screens say, offers
/// found online are kept apart from what is saved, and a tap does the one
/// thing it promises.
Map<String, dynamic> _feed({
  bool available = true,
  bool enabled = true,
  String? problem,
  bool found = true,
  int loungeUsed = 1,
  bool fuelToCheck = true,
  bool benefits = true,
}) =>
    {
      'strip': [
        {'kind': 'EXPIRING', 'tag': 'Ends in 2 days', 'title': '60% off up to ₹120', 'detail': 'Code SL60 at swiggy', 'ref': 'p1'},
        {'kind': 'CARD', 'tag': 'Which card today', 'title': 'Regalia', 'detail': '47 days to pay', 'ref': null},
      ],
      'cardToday': {'accountId': 'k1', 'name': 'Regalia', 'last4': '4521', 'floatDays': 47},
      'places': ['Swiggy', 'Amazon'],
      'expiring': [],
      'forYou': [],
      'found': [
        if (found)
          {
            'id': 'f1',
            'kind': 'COUPON',
            'title': '₹300 off on ₹1,499 at Myntra',
            'merchant': 'Myntra',
            'code': 'MYN300',
            'daysLeft': 5,
            'sourceName': 'myntra.com',
            'sourceUrl': 'https://example.com/a',
          },
      ],
      'benefits': [
        if (benefits) ...[
          {
            'id': 'b1',
            'accountId': 'k1',
            'cardName': 'Regalia',
            'kind': 'COUNT',
            'title': 'Domestic lounge visits',
            'period': 'QUARTER',
            'allowance': 3,
            'needsReview': false,
            'used': loungeUsed,
            'left': 3 - loungeUsed,
            'value': '${3 - loungeUsed} left',
            'detail': '$loungeUsed of 3 used this quarter',
          },
          {
            'id': 'b2',
            'accountId': 'k1',
            'cardName': 'Regalia',
            'kind': 'FUEL',
            'title': 'Fuel surcharge waiver',
            'period': 'MONTH',
            'percent': 1,
            'capMinor': 10000,
            'needsReview': fuelToCheck,
            'value': '₹62 used',
            'detail': 'Up to ₹100 a month',
          },
        ],
      ],
      'finder': {'available': available, 'enabled': enabled, 'lookedAt': '2026-12-30T01:32:00.000Z', 'problem': problem},
    };

const _cards = [
  {'id': 'k1', 'bankName': 'HDFC Bank', 'nickname': 'Regalia', 'last4': '4521', 'accountType': 'CARD'},
];

http.Response _json(Object? body, [int status = 200]) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

/// A server that answers the Deals screen's reads, and hands every write to [onWrite].
MockClient _server(Map<String, dynamic> Function() feed, {http.Response? Function(http.Request request)? onWrite}) => MockClient((request) async {
      final path = request.url.path;
      if (request.method != 'GET') {
        final answer = onWrite?.call(request);
        if (answer != null) return answer;
        return _json({});
      }
      if (path.endsWith('/deals')) return _json(feed());
      if (path.endsWith('/accounts')) return _json(_cards);
      if (path.endsWith('/perks/lookup')) {
        return _json({
          'query': 'myntra',
          'matches': [],
          'found': feed()['found'],
          'verdict': 'Nothing saved at myntra.',
        });
      }
      if (path.endsWith('/perks') || path.endsWith('/categories')) return _json([]);
      return _json({});
    });

Future<void> _pump(WidgetTester tester, Widget home) async {
  tester.view.physicalSize = const Size(1080, 6000);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: home));
  // A reply takes a few turns to arrive, and nothing is animating meanwhile to keep the tester pumping.
  for (var i = 0; i < 6; i++) {
    await tester.pump(const Duration(milliseconds: 20));
  }
  await tester.pumpAndSettle();
}

void main() {
  // Before anything loads: the first request reads the stored sign-in.
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('reads what the server sends, and survives what it leaves out', () {
    final feed = DealsFeed.fromJson(_feed());
    expect(feed.strip.map((card) => card.kind), ['EXPIRING', 'CARD']);
    expect(feed.cardTodayName, 'Regalia');
    expect(feed.cardTodayFloatDays, 47);
    expect(feed.places, ['Swiggy', 'Amazon']);
    expect(feed.found.single.code, 'MYN300');
    expect(feed.benefits.first.isCount, isTrue);
    expect(feed.benefits.last.needsReview, isTrue);
    expect(feed.finder.available, isTrue);
    expect(feed.finder.lookedAt, isNotNull);

    final empty = DealsFeed.fromJson({});
    expect(empty.strip, isEmpty);
    expect(empty.cardTodayName, isNull);
    expect(empty.finder.available, isFalse);
    expect(empty.finder.enabled, isTrue);

    final lookup = PerkLookup.fromJson({'verdict': 'Nothing saved.', 'found': _feed()['found']});
    expect(lookup.found.single.sourceName, 'myntra.com');
    expect(PerkLookup.fromJson({'verdict': ''}).found, isEmpty);
  });

  test('says when something ends and when the last look was', () {
    expect(endsWords(0), 'Ends today');
    expect(endsWords(1), 'Ends tomorrow');
    expect(endsWords(5), 'Ends in 5 days');
    final now = DateTime(2026, 7, 15, 18);
    expect(lookedWords(DateTime(2026, 7, 15, 7, 2), now: now), 'Looked today, 7:02 am');
    expect(lookedWords(DateTime(2026, 7, 14, 7, 2), now: now), 'Looked yesterday');
    expect(lookedWords(DateTime(2026, 7, 9, 7, 2), now: now), 'Looked 9 Jul');
  });

  testWidgets('the strip shows the cards, and stays away when there are none', (tester) async {
    var opened = 0;
    await http.runWithClient(() async {
      // Not awaited: inside a widget test the reply only arrives once the tester pumps.
      DealsService.instance.load();
      await _pump(tester, Scaffold(body: Padding(padding: const EdgeInsets.all(16), child: DealsStrip(onSeeAll: () => opened += 1))));
      expect(find.text('Deals for you'), findsOneWidget);
      expect(find.text('Ends in 2 days'), findsOneWidget);
      expect(find.text('60% off up to ₹120'), findsOneWidget);
      expect(find.text('Which card today'), findsOneWidget);
      await tester.tap(find.text('See all'));
      expect(opened, 1);
      expect(tester.takeException(), isNull);
    }, () => _server(_feed));

    DealsService.instance.clear();
    await http.runWithClient(() async {
      DealsService.instance.load();
      await _pump(tester, const Scaffold(body: DealsStrip()));
      expect(find.text('Deals for you'), findsNothing);
    }, () => _server(() => {..._feed(), 'strip': []}));
  });

  testWidgets('Deals leads with the question and keeps finds apart from what is saved', (tester) async {
    final writes = <String>[];
    var saved = false;
    await http.runWithClient(() async {
      await _pump(tester, PerksScreen(key: UniqueKey(), embedded: true));
      expect(find.text('Where are you paying?'), findsOneWidget);
      expect(find.text('Swiggy'), findsOneWidget);
      expect(find.text('Deals for you'), findsOneWidget);
      expect(find.text('Found online'), findsOneWidget);
      expect(find.text('₹300 off on ₹1,499 at Myntra'), findsOneWidget);
      expect(find.text('Found on myntra.com. Check it before you use it.'), findsOneWidget);
      expect(find.text('MYN300'), findsOneWidget);
      expect(find.text('Card perks'), findsOneWidget);
      expect(find.text('Regalia, 47 days to pay'), findsOneWidget);
      expect(find.text('2 left'), findsOneWidget);
      expect(find.text('Regalia · 1 of 3 used this quarter'), findsOneWidget);
      expect(find.text('₹62 used'), findsOneWidget);
      // The fuel waiver was a guess, and says so.
      expect(find.text('To check'), findsOneWidget);
      expect(find.textContaining('1 benefit was filled in by AI'), findsOneWidget);

      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();
      expect(writes, ['POST /deals/found/f1/save']);
      expect(find.text('Saved to your perks.'), findsOneWidget);
      expect(find.text('₹300 off on ₹1,499 at Myntra'), findsNothing);
      expect(tester.takeException(), isNull);
    }, () => _server(
          () => _feed(found: !saved),
          onWrite: (request) {
            writes.add('${request.method} ${request.url.path}');
            saved = true;
            return null;
          },
        ));
  });

  testWidgets('a lounge visit is ticked off, and a shop paid often is one tap', (tester) async {
    final writes = <String>[];
    var used = 1;
    await http.runWithClient(() async {
      await _pump(tester, PerksScreen(key: UniqueKey(), embedded: true));

      await tester.tap(find.byTooltip('Used one'));
      await tester.pumpAndSettle();
      expect(writes.single, 'POST /deals/benefits/b1/use {"undo":false}');
      expect(find.text('1 left'), findsOneWidget);
      expect(find.text('Marked one used.'), findsOneWidget);

      // The place chip asks about that shop; finds for it sit under the answer.
      await tester.tap(find.text('Amazon'));
      await tester.pumpAndSettle();
      expect(find.text('Nothing saved at myntra.'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }, () => _server(
          () => _feed(loungeUsed: used),
          onWrite: (request) {
            writes.add('${request.method} ${request.url.path} ${request.body}');
            used = 2;
            return null;
          },
        ));
  });

  testWidgets('without a key it says how to turn looking on, and a failed look says why', (tester) async {
    await http.runWithClient(() async {
      await _pump(tester, PerksScreen(key: UniqueKey(), embedded: true));
      expect(find.textContaining('Add a Gemini API key in Settings'), findsOneWidget);
      expect(find.text('Look now'), findsNothing);
    }, () => _server(() => _feed(available: false, found: false)));

    DealsService.instance.clear();
    await http.runWithClient(() async {
      await _pump(tester, PerksScreen(key: UniqueKey(), embedded: true));
      expect(find.text('Look now'), findsOneWidget);
      expect(find.text('Gemini could not search the web with your key.'), findsOneWidget);
    }, () => _server(() => _feed(found: false, problem: 'Gemini could not search the web with your key.')));
  });

  testWidgets('looking online can be switched off and run by hand', (tester) async {
    final writes = <String>[];
    var enabled = true;
    await http.runWithClient(() async {
      await _pump(tester, PerksScreen(key: UniqueKey(), embedded: true));
      await tester.tap(find.text('Look now'));
      await tester.pumpAndSettle();
      expect(find.text('Found 2 offers online.'), findsOneWidget);

      await tester.tap(find.byType(Switch));
      await tester.pumpAndSettle();
      expect(writes, ['/deals/find', '/deals/finder {"enabled":false}']);
      expect(find.text('Look now'), findsNothing);
      expect(tester.takeException(), isNull);
    }, () => _server(
          () => _feed(enabled: enabled),
          onWrite: (request) {
            if (request.url.path.endsWith('/deals/find')) {
              writes.add(request.url.path);
              return _json({'looked': true, 'found': 2, 'problem': null, 'feed': _feed()});
            }
            writes.add('${request.url.path} ${request.body}');
            enabled = false;
            return null;
          },
        ));
  });

  testWidgets("AI fills in a card's benefits, and each waits to be checked", (tester) async {
    final writes = <String>[];
    var asked = false;
    final cards = _cards.map(Account.fromJson).toList();
    await http.runWithClient(() async {
      DealsService.instance.load();
      await _pump(
        tester,
        Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => CardBenefitsSheet.open(context, cards: cards),
              child: const Text('open'),
            ),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text('Nothing added for Regalia yet.'), findsOneWidget);
      // The name to ask by starts as the bank and what the card is called.
      expect(find.widgetWithText(TextField, 'HDFC Bank Regalia'), findsOneWidget);

      await tester.tap(find.text('Fill in with AI'));
      await tester.pumpAndSettle();
      expect(writes.single, '/deals/benefits/suggest {"accountId":"k1","product":"HDFC Bank Regalia"}');
      expect(find.text('Domestic lounge visits'), findsOneWidget);
      expect(find.text('Fuel surcharge waiver'), findsOneWidget);
      expect(find.textContaining('AI filled in 2.'), findsOneWidget);

      // Opening the guess says where it came from, and saving confirms it.
      await tester.tap(find.text('Fuel surcharge waiver'));
      await tester.pumpAndSettle();
      expect(find.textContaining("AI filled this in from the card's name."), findsOneWidget);
      await tester.tap(find.text('Looks right, save'));
      await tester.pumpAndSettle();
      expect(writes.last, startsWith('/deals/benefits/b2 {'));
      expect(writes.last, contains('"kind":"FUEL"'));
      expect(writes.last, contains('"capMinor":10000'));
      expect(tester.takeException(), isNull);
    }, () => _server(
          () => _feed(benefits: asked),
          onWrite: (request) {
            writes.add('${request.url.path} ${request.body}');
            asked = true;
            if (request.url.path.endsWith('/suggest')) return _json({'suggested': 2, 'benefits': []});
            return null;
          },
        ));
  });
}
