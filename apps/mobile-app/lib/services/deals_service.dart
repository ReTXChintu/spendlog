import 'package:flutter/foundation.dart';
import '../models/deal_models.dart';
import 'api_client.dart';

/// The Deals feed, held once for the whole app: the strip on Home and the
/// Deals tab show the same cards, and both change together when a find is
/// saved or a lounge visit ticked off.
class DealsService extends ChangeNotifier {
  DealsService._();
  static final DealsService instance = DealsService._();

  DealsFeed? _value;
  bool _looking = false;

  /// Null until the first load answers.
  DealsFeed? get value => _value;

  /// A look online is under way.
  bool get looking => _looking;

  void _set(Map<String, dynamic> json) {
    _value = DealsFeed.fromJson(json);
    notifyListeners();
  }

  /// Reads the feed again. Quiet on failure: what was showing stays.
  Future<void> load() async {
    try {
      _set(await ApiClient.instance.get('/deals') as Map<String, dynamic>);
    } catch (_) {
      // The strip is an extra; the screens it sits on work without it.
    }
  }

  /// Runs [work] and reads the feed again. Returns null when it worked,
  /// else what to say.
  Future<String?> _then(Future<dynamic> Function() work) async {
    try {
      await work();
      await load();
      return null;
    } on ApiException catch (error) {
      return error.message;
    } catch (_) {
      return "Couldn't reach the server. Try again.";
    }
  }

  /// Looks for offers online now. Returns what to say afterwards.
  Future<String> lookNow() async {
    if (_looking) return 'Still looking.';
    _looking = true;
    notifyListeners();
    try {
      final json = await ApiClient.instance.post('/deals/find') as Map<String, dynamic>;
      _set(json['feed'] as Map<String, dynamic>);
      final problem = json['problem'] as String?;
      if (problem != null) return problem;
      final found = (json['found'] as num?)?.toInt() ?? 0;
      if (found == 0) return 'Nothing new found online.';
      return found == 1 ? 'Found 1 offer online.' : 'Found $found offers online.';
    } on ApiException catch (error) {
      return error.message;
    } catch (_) {
      return "Couldn't reach the server. Try again.";
    } finally {
      _looking = false;
      notifyListeners();
    }
  }

  Future<String?> setFinder(bool enabled) => _then(() => ApiClient.instance.post('/deals/finder', {'enabled': enabled}));

  /// A find becomes one of the user's perks, still marked as unchecked.
  Future<String?> save(DealFind find) => _then(() => ApiClient.instance.post('/deals/found/${find.id}/save'));

  Future<String?> dismiss(DealFind find) => _then(() => ApiClient.instance.post('/deals/found/${find.id}/dismiss'));

  /// Ticks a counted benefit off, or takes the last tick back.
  Future<String?> useBenefit(CardBenefit benefit, {bool undo = false}) =>
      _then(() => ApiClient.instance.post('/deals/benefits/${benefit.id}/use', {'undo': undo}));

  Future<String?> removeBenefit(CardBenefit benefit) => _then(() => ApiClient.instance.delete('/deals/benefits/${benefit.id}'));

  /// Adds a benefit, or corrects one - which also confirms a suggestion.
  Future<String?> saveBenefit(Map<String, dynamic> fields, {String? id}) => _then(
        () => id == null ? ApiClient.instance.post('/deals/benefits', fields) : ApiClient.instance.patch('/deals/benefits/$id', fields),
      );

  /// Asks Gemini what a card gives. The answers arrive marked for review.
  /// Returns how many were suggested, or what went wrong.
  Future<(int?, String?)> suggest(String accountId, String product) async {
    int? suggested;
    final problem = await _then(() async {
      final json = await ApiClient.instance.post('/deals/benefits/suggest', {
        'accountId': accountId,
        if (product.trim().length >= 2) 'product': product.trim(),
      }) as Map<String, dynamic>;
      suggested = (json['suggested'] as num?)?.toInt() ?? 0;
    });
    return (suggested, problem);
  }

  void clear() {
    _value = null;
    _looking = false;
    notifyListeners();
  }
}
