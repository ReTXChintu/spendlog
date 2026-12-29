import 'package:flutter/foundation.dart';
import '../models/reward_models.dart';
import 'api_client.dart';
import 'notification_voice.dart';
import 'reminder_service.dart';

/// The signed-in owner's rewards, held once for the whole app: the coins in
/// the bar, the streak card on Home and the Play tab all show the same
/// figure, and all change together when a check-in or a named payment
/// earns something.
class RewardsService extends ChangeNotifier {
  RewardsService._();
  static final RewardsService instance = RewardsService._();

  Rewards? _value;
  bool _failed = false;
  bool _busy = false;

  /// Null until the first load answers.
  Rewards? get value => _value;

  /// The last load failed and there is nothing older to show.
  bool get failed => _failed && _value == null;
  bool get busy => _busy;

  void _set(Map<String, dynamic> json) {
    _value = Rewards.fromJson(json);
    _failed = false;
    notifyListeners();
    // The evening nudge follows the streak: tonight if today is still to do.
    final streak = _value!.streak;
    ReminderService.instance.scheduleStreak(days: streak.days, checkedInToday: streak.checkedInToday);
  }

  /// Reads the rewards again. Quiet on failure: what was showing stays.
  Future<void> load() async {
    try {
      _set(await ApiClient.instance.get('/rewards') as Map<String, dynamic>);
    } catch (_) {
      _failed = true;
      notifyListeners();
    }
  }

  /// Today's check-in. Returns the coins it earned: 0 when today was
  /// already checked in, null when it could not be reached.
  Future<int?> checkIn() async {
    if (_busy) return null;
    _busy = true;
    notifyListeners();
    try {
      final json = await ApiClient.instance.post('/rewards/check-in') as Map<String, dynamic>;
      _set(json['rewards'] as Map<String, dynamic>);
      return (json['earned'] as num?)?.toInt() ?? 0;
    } catch (_) {
      return null;
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  /// Buys a streak freeze. Returns null when it worked, else what to say.
  Future<String?> buyFreeze() async {
    if (_busy) return null;
    _busy = true;
    notifyListeners();
    try {
      _set(await ApiClient.instance.post('/rewards/freeze') as Map<String, dynamic>);
      return null;
    } on ApiException catch (error) {
      return error.message;
    } catch (_) {
      return "Couldn't reach the server. Try again.";
    } finally {
      _busy = false;
      notifyListeners();
    }
  }

  /// Tells the server which voice was picked on this phone, so the
  /// notifications it sends match the ones the phone schedules. Quiet on
  /// failure: it is sent again the next time the app opens.
  Future<void> syncVoice() async {
    try {
      await ApiClient.instance.post('/rewards/voice', {'voice': (await savedNoteVoice()).name});
    } catch (_) {
      // Next time.
    }
  }

  /// Spend pings on or off. Returns whether the server took it.
  Future<bool> setSpendPings(bool enabled) async {
    try {
      await ApiClient.instance.post('/rewards/pings', {'enabled': enabled});
      await load();
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Signing out: the next person starts from nothing.
  void clear() {
    _value = null;
    _failed = false;
    notifyListeners();
    ReminderService.instance.cancelStreak();
  }
}
