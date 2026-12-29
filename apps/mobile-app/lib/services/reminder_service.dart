import 'dart:convert';
import 'dart:ui' show DartPluginRegistrant;
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
// 10 years is the small build of the database. Only one zone is ever
// looked up and it is parsed on the way to the first frame, so the full
// 1.9MB of every zone back to 1900 is not worth the startup cost.
import 'package:timezone/data/latest_10y.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;
import 'package:workmanager/workmanager.dart';
import '../config.dart';
import '../models/savings_game_models.dart';
import 'credential_store.dart';
import 'notification_voice.dart';
import 'perk_reader.dart';
import 'plan_warning_rule.dart';

const String _dailyEnabledKey = 'spendlog_reminder_daily';
const String _nagEnabledKey = 'spendlog_reminder_nag';
const String _billsEnabledKey = 'spendlog_reminder_bills';

/// The bills already told about, so a bill is announced once rather than
/// every half hour until it is paid.
const String _billsSeenKey = 'spendlog_reminder_bills_seen';

const String _nagTask = 'spendlog-review-nag';

/// Warn when the savings plan is being broken. On unless switched off.
const String _planEnabledKey = 'spendlog_reminder_plan';
const String _planLastShownKey = 'spendlog_plan_warn_last';
const String _planSignatureKey = 'spendlog_plan_warn_signature';
const String _planDayKey = 'spendlog_plan_warn_day';
const String _planCountKey = 'spendlog_plan_warn_count';

/// The screenshot import being waited on. Whoever sees it finish first -
/// the app or the background task - removes this and says so, which is
/// what keeps it to one notification.
const String perkImportWatchKey = 'spendlog_perk_import_watch';

/// What a coupons notification opens when tapped.
const String perksPayload = 'perks';

/// Starts the payload of a push the app showed itself; the push's data
/// follows, as JSON, so a tap opens the same screen the shade's would.
const String pushPayloadPrefix = 'push:';

/// Where the server's pushes go: the ones the app shows while it is open,
/// and (through the manifest) the ones Firebase shows while it is not.
const AndroidNotificationChannel pushChannel = AndroidNotificationChannel(
  'spendlog-alerts',
  'Alerts',
  description: 'Balance checks, subscriptions, groups and the monthly summary.',
  importance: Importance.high,
);

/// The payload for a push shown by the app, and back again. Null for a
/// payload that is not one, or whose data cannot be read.
String pushPayload(Map<String, dynamic> data) => '$pushPayloadPrefix${jsonEncode(data)}';

Map<String, dynamic>? pushDataFrom(String payload) {
  if (!payload.startsWith(pushPayloadPrefix)) return null;
  try {
    final data = jsonDecode(payload.substring(pushPayloadPrefix.length));
    return data is Map<String, dynamic> ? data : null;
  } catch (_) {
    return null;
  }
}

/// Notification ids. Fixed so that re-scheduling replaces rather than piles up.
const int _dailyNotificationId = 1;
const int _nagNotificationId = 2;
const int _billNotificationId = 3;
const int _couponNotificationId = 4;
const int _planNotificationId = 5;
const int _otherPaidNotificationId = 6;

/// The evening nudge when today has not been checked in yet.
const int _streakNotificationId = 9;

/// A savings game's reminder, one per kind of game: off until switched on
/// in that game. The key is this prefix and the kind ("DAY_365").
const String _gameEnabledPrefix = 'spendlog_reminder_game_';

/// The kinds of savings game, in the server's order: a game's reminder has
/// the notification id [_gameNotificationBase] plus its place here.
const List<String> savingsGameKinds = [
  'DAY_365',
  'WEEK_52',
  'NO_SPEND',
  'ROUND_UP',
  'LEFTOVER_SWEEP',
  'MERCHANT_DETOX',
  'RAISE_MATCH',
];
const int _gameNotificationBase = 20;

int _gameNotificationId(String kind) => _gameNotificationBase + savingsGameKinds.indexOf(kind).clamp(0, 50);

/// When a savings game's reminder comes, IST.
const int gameReminderHour = 9;

/// What the evening "did anyone else pay?" opens, as a push's data type.
const String otherPaidType = 'OTHER_PAID';

/// The hours the nagging runs between.
const int _nagFromHour = 6;
const int _nagUntilHour = 22;

/// One notification id per half-hour slot, from 06:00 to 22:00. Fixed and
/// contiguous so the whole day can be armed and cancelled as a block.
const int _nagSlotBaseId = 100;

/// When the background task last managed to run, so "it is not working"
/// can be answered with a time instead of a shrug.
const String _nagLastRunKey = 'spendlog_reminder_nag_last_run';

/// Reminders to go back over yesterday's payments.
///
/// The midnight nudge is a fixed time, so the notification plugin
/// schedules it once and forgets. The follow-ups have a condition attached
/// — only while something is still uncategorised — which is why they were
/// a background task asking the server every half hour.
///
/// That did not fire. WorkManager's periodic work is advisory on Android:
/// Doze defers it, and most OEM battery managers stop it outright once the
/// app has been in the background for a while. The midnight reminder kept
/// working throughout, because an alarm is not the same machinery.
///
/// So the follow-ups are alarms now too — one per half-hour slot, repeating
/// daily — and the condition moved to where it can actually be evaluated:
/// the app arms the day's slots when it sees something uncategorised and
/// cancels them when it sees nothing. Since categorising happens in the
/// app, the nagging stops within a moment of the work being done. The
/// background task is still registered and still preferred when it runs,
/// because it can be precise about the count; it is no longer relied on.
class ReminderService {
  ReminderService._();
  static final ReminderService instance = ReminderService._();

  final FlutterLocalNotificationsPlugin _plugin = FlutterLocalNotificationsPlugin();
  bool _ready = false;

  Future<void> init() async {
    if (_ready) return;

    tz_data.initializeTimeZones();
    // Fixed rather than read from the device: every date in SpendLog is
    // IST, and a reminder about "yesterday" has to mean the same day the
    // ledger does.
    tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));

    await _plugin.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
      ),
      onDidReceiveNotificationResponse: (response) => _opened(response.payload),
    );

    await Workmanager().initialize(reminderTaskDispatcher);
    _ready = true;

    // A tap that launched the app from cold arrives here rather than
    // through the callback above.
    final launch = await _plugin.getNotificationAppLaunchDetails();
    if (launch?.didNotificationLaunchApp ?? false) {
      _opened(launch!.notificationResponse?.payload);
    }

    // Registered on every launch: the savings-plan warning is on by
    // default, so nobody ever flips a switch that would register it.
    await _rescheduleBackgroundTask(keep: true);
  }

  /// Set by whoever can navigate; a tap that comes before that is held.
  void Function(String payload)? _onOpen;
  String? _pendingOpen;

  set onNotificationOpened(void Function(String payload)? handler) {
    _onOpen = handler;
    final pending = _pendingOpen;
    if (handler != null && pending != null) {
      _pendingOpen = null;
      handler(pending);
    }
  }

  /// The same for a tapped push the app showed itself, which gets the
  /// push's data rather than a payload string.
  void Function(Map<String, dynamic> data)? _onPushOpen;
  Map<String, dynamic>? _pendingPushOpen;

  set onPushOpened(void Function(Map<String, dynamic> data)? handler) {
    _onPushOpen = handler;
    final pending = _pendingPushOpen;
    if (handler != null && pending != null) {
      _pendingPushOpen = null;
      handler(pending);
    }
  }

  void _opened(String? payload) {
    if (payload == null) return;
    if (payload.startsWith(pushPayloadPrefix)) {
      final data = pushDataFrom(payload);
      if (data == null) return;
      final handler = _onPushOpen;
      if (handler == null) {
        _pendingPushOpen = data;
      } else {
        handler(data);
      }
      return;
    }
    final handler = _onOpen;
    if (handler == null) {
      _pendingOpen = payload;
    } else {
      handler(payload);
    }
  }

  /// "3 coupons ready to review", from the app while it is running.
  Future<void> showImportFinished(PerkImportJob job) async {
    await init();
    await _showImportFinished(_plugin, job);
  }

  /// Created up front so Firebase can use it for the pushes it shows
  /// itself, which it only does into a channel that already exists.
  Future<void> createPushChannel() async {
    await init();
    await _plugin
        .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
        ?.createNotificationChannel(pushChannel);
  }

  /// A push that arrived while the app was open. Firebase only puts a
  /// push in the shade while the app is in the background; in the
  /// foreground it hands it to the app, which has to show it or lose it.
  Future<void> showPush({
    required int id,
    required String title,
    required String body,
    required Map<String, dynamic> data,
  }) async {
    await init();
    await _plugin.show(
      id: id,
      title: title,
      body: body,
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          pushChannel.id,
          pushChannel.name,
          channelDescription: pushChannel.description,
          importance: pushChannel.importance,
          priority: Priority.high,
          styleInformation: BigTextStyleInformation(body),
        ),
      ),
      payload: pushPayload(data),
    );
  }

  /// The evening "did anyone else pay?" for a group, every day at [hour]
  /// and [minute] IST. Re-scheduling replaces it, so calling this on every
  /// launch keeps one. A tap opens the "someone else paid" form.
  Future<void> scheduleOtherPaid({required int hour, required int minute, required String groupName}) async {
    await init();
    final now = tz.TZDateTime.now(tz.local);
    final today = tz.TZDateTime(tz.local, now.year, now.month, now.day, hour, minute);
    final copy = noteCopy(NoteKind.otherPaid, await savedNoteVoice(), name: groupName);
    await _plugin.zonedSchedule(
      id: _otherPaidNotificationId,
      title: copy.title,
      body: copy.body,
      scheduledDate: today.isAfter(now) ? today : today.add(const Duration(days: 1)),
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          'spendlog-other-paid',
          'Who else paid',
          channelDescription: 'Each evening, a reminder to add what someone else in your group paid.',
          importance: Importance.defaultImportance,
        ),
      ),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      matchDateTimeComponents: DateTimeComponents.time,
      payload: pushPayload(const {'type': otherPaidType}),
    );
  }

  Future<void> cancelOtherPaid() async {
    await init();
    await _plugin.cancel(id: _otherPaidNotificationId);
  }

  /// The streak's evening nudge, at 8:30 pm: tonight while today is still
  /// to check in, from tomorrow once it is. Called whenever the rewards are
  /// read, so a check-in moves it within a moment. It only shows where
  /// notifications are already allowed; it never asks for the permission.
  Future<void> scheduleStreak({required int days, required bool checkedInToday}) async {
    try {
      await init();
      final now = tz.TZDateTime.now(tz.local);
      final tonight = tz.TZDateTime(tz.local, now.year, now.month, now.day, 20, 30);
      final at = !checkedInToday && tonight.isAfter(now) ? tonight : tonight.add(const Duration(days: 1));
      final copy = noteCopy(NoteKind.streak, await savedNoteVoice(), on: at, count: days);
      await _plugin.zonedSchedule(
        id: _streakNotificationId,
        title: copy.title,
        body: copy.body,
        scheduledDate: at,
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            'spendlog-streak',
            'Streak',
            channelDescription: 'An evening reminder on days you have not checked in yet.',
            importance: Importance.defaultImportance,
          ),
        ),
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      );
    } catch (_) {
      // No notifications here (or not yet allowed): the streak card still says it.
    }
  }

  Future<void> cancelStreak() async {
    try {
      await init();
      await _plugin.cancel(id: _streakNotificationId);
    } catch (_) {
      // Nothing was scheduled.
    }
  }

  Future<bool> planWarningsEnabled() async =>
      (await SharedPreferences.getInstance()).getBool(_planEnabledKey) ?? true;

  Future<bool> setPlanWarningsEnabled(bool enabled) async {
    await init();
    final prefs = await SharedPreferences.getInstance();

    if (!enabled) {
      await prefs.setBool(_planEnabledKey, false);
      await _plugin.cancel(id: _planNotificationId);
      await _rescheduleBackgroundTask();
      return false;
    }

    if (!await requestPermission()) {
      await prefs.setBool(_planEnabledKey, false);
      return false;
    }
    await prefs.setBool(_planEnabledKey, true);
    await _rescheduleBackgroundTask();
    return true;
  }

  Future<bool> gameReminderEnabled(String kind) async =>
      (await SharedPreferences.getInstance()).getBool('$_gameEnabledPrefix$kind') ?? false;

  /// A savings game's reminder, at 9 am: a tile game's suggestion for the
  /// day (the 365 Challenge each morning, the 52-week ladder on the first
  /// day of each week); an amount game's own prompt (the round-up jar
  /// weekly, the leftover sweep on the day before salary, the raise share
  /// as each month begins).
  ///
  /// It is one alarm at a time, not a repeating one: what it says changes
  /// with every transfer, so it is armed for the next time with what the
  /// game says then, each time the game is opened and each time the
  /// background task runs (armGameReminder).
  Future<bool> setGameReminderEnabled(bool enabled, {required SavingsGame game}) async {
    await init();
    final prefs = await SharedPreferences.getInstance();
    final key = '$_gameEnabledPrefix${game.kind}';
    if (!enabled) {
      await prefs.setBool(key, false);
      await _plugin.cancel(id: _gameNotificationId(game.kind));
      await _rescheduleBackgroundTask();
      return false;
    }
    if (!await requestPermission()) {
      await prefs.setBool(key, false);
      return false;
    }
    await prefs.setBool(key, true);
    await _armGame(_plugin, game);
    await _rescheduleBackgroundTask();
    return true;
  }

  /// Arms the game's next reminder from [game] as it stands now.
  Future<void> armGameReminder(SavingsGame game) async {
    await init();
    await _armGame(_plugin, game);
  }

  Future<void> cancelGameReminder(String kind) async {
    await init();
    await _plugin.cancel(id: _gameNotificationId(kind));
  }

  /// Make sure the background task is there while an import is being
  /// waited on, so it can still say "done" after the app is closed.
  Future<void> ensureBackgroundTask() async {
    await init();
    await _rescheduleBackgroundTask(keep: true);
  }

  /// Below Android 13 this reports whether notifications are switched on
  /// for the app rather than prompting, which is the answer that matters
  /// either way: can a reminder actually appear.
  Future<bool> requestPermission() async {
    await init();
    try {
      final android = _plugin
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      return await android?.requestNotificationsPermission() ?? false;
    } catch (_) {
      // Another request is already in flight; treat it as a no for now.
      return false;
    }
  }

  Future<bool> dailyEnabled() async =>
      (await SharedPreferences.getInstance()).getBool(_dailyEnabledKey) ?? false;

  Future<bool> nagEnabled() async =>
      (await SharedPreferences.getInstance()).getBool(_nagEnabledKey) ?? false;

  /// The midnight nudge: yesterday is over, go and label it.
  ///
  /// Returns whether it is actually armed — false means the permission was
  /// refused, so the caller should not leave a switch showing "on".
  Future<bool> setDailyEnabled(bool enabled) async {
    await init();
    final prefs = await SharedPreferences.getInstance();

    if (!enabled) {
      await prefs.setBool(_dailyEnabledKey, false);
      await _plugin.cancel(id: _dailyNotificationId);
      return false;
    }

    if (!await requestPermission()) {
      await prefs.setBool(_dailyEnabledKey, false);
      return false;
    }
    await prefs.setBool(_dailyEnabledKey, true);

    final copy = noteCopy(NoteKind.dayDone, await savedNoteVoice());
    await _plugin.zonedSchedule(
      id: _dailyNotificationId,
      title: copy.title,
      body: copy.body,
      scheduledDate: _nextMidnight(),
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          'spendlog-daily',
          'Daily reminder',
          channelDescription: 'A nudge at midnight to go back over the day just finished.',
          importance: Importance.defaultImportance,
        ),
      ),
      // Inexact on purpose: an exact alarm needs a permission Android 12
      // makes people grant by hand, and a reminder that lands at ten past
      // midnight is the same reminder.
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      matchDateTimeComponents: DateTimeComponents.time,
    );
    return true;
  }

  /// The follow-ups, which only fire while there is something left to do.
  Future<bool> setNagEnabled(bool enabled) async {
    await init();
    final prefs = await SharedPreferences.getInstance();

    if (!enabled) {
      await prefs.setBool(_nagEnabledKey, false);
      await _plugin.cancel(id: _nagNotificationId);
      await _disarmSlots();
      await _rescheduleBackgroundTask();
      return false;
    }

    if (!await requestPermission()) {
      await prefs.setBool(_nagEnabledKey, false);
      return false;
    }
    await prefs.setBool(_nagEnabledKey, true);
    await _rescheduleBackgroundTask();
    return true;
  }

  /// Arm or disarm the day's follow-ups from a count the app already has.
  ///
  /// Called wherever the number of uncategorised payments becomes known —
  /// which is every time the dashboard loads, so in practice every time
  /// the app is opened or pulled to refresh. That is what keeps the
  /// nagging honest without a background task: the moment the last one is
  /// categorised, the app is by definition open, and the rest of the day's
  /// slots come off.
  Future<void> updateFollowUps(int uncategorised) async {
    final prefs = await SharedPreferences.getInstance();
    if (!(prefs.getBool(_nagEnabledKey) ?? false)) return;

    await init();

    if (uncategorised == 0) {
      await _plugin.cancel(id: _nagNotificationId);
      await _disarmSlots();
      return;
    }

    await _armSlots();
  }

  /// Every half hour from 06:00 to 22:00, repeating daily.
  ///
  /// No count in the wording. It is fixed at the moment of arming and
  /// would be stale the moment anything was categorised, and a reminder
  /// that says the wrong number is worse than one that says none.
  Future<void> _armSlots() async {
    final copy = noteCopy(NoteKind.needNames, await savedNoteVoice());
    for (final (index, slot) in _slots().indexed) {
      await _plugin.zonedSchedule(
        id: _nagSlotBaseId + index,
        title: copy.title,
        body: copy.body,
        scheduledDate: slot,
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            'spendlog-review',
            'Still to categorise',
            channelDescription:
                'Repeats through the day while yesterday still has uncategorised payments.',
            importance: Importance.defaultImportance,
          ),
        ),
        androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
        matchDateTimeComponents: DateTimeComponents.time,
      );
    }
  }

  Future<void> _disarmSlots() async {
    for (var index = 0; index < _slotCount; index += 1) {
      await _plugin.cancel(id: _nagSlotBaseId + index);
    }
  }

  /// When the background task last ran, for the settings screen to show.
  /// Null means it has never managed to - which is the answer on a phone
  /// whose battery manager stops it, and worth saying out loud.
  Future<DateTime?> followUpsLastRan() async {
    final raw = (await SharedPreferences.getInstance()).getString(_nagLastRunKey);
    return raw == null ? null : DateTime.tryParse(raw);
  }

  Future<bool> billsEnabled() async =>
      (await SharedPreferences.getInstance()).getBool(_billsEnabledKey) ?? false;

  /// Said once per statement, so it shares the half-hourly task the
  /// follow-ups already use rather than scheduling one of its own.
  Future<bool> setBillsEnabled(bool enabled) async {
    await init();
    final prefs = await SharedPreferences.getInstance();

    if (!enabled) {
      await prefs.setBool(_billsEnabledKey, false);
      await _plugin.cancel(id: _billNotificationId);
      await _rescheduleBackgroundTask();
      return false;
    }

    if (!await requestPermission()) {
      await prefs.setBool(_billsEnabledKey, false);
      return false;
    }
    await prefs.setBool(_billsEnabledKey, true);
    await _rescheduleBackgroundTask();
    return true;
  }

  /// The one periodic task both background reminders run off. Registered
  /// while either wants it and cancelled once neither does, so nothing
  /// wakes up to ask questions nobody is listening for.
  ///
  /// [keep] leaves an already-registered task alone, so calling this on
  /// every launch does not keep pushing its next run further away.
  Future<void> _rescheduleBackgroundTask({bool keep = false}) async {
    final prefs = await SharedPreferences.getInstance();
    final wanted = (prefs.getBool(_nagEnabledKey) ?? false) ||
        (prefs.getBool(_billsEnabledKey) ?? false) ||
        (prefs.getBool(_planEnabledKey) ?? true) ||
        _anyGameReminder(prefs) ||
        prefs.getString(perkImportWatchKey) != null;

    if (!wanted) {
      await Workmanager().cancelByUniqueName(_nagTask);
      return;
    }
    if (!keep) await Workmanager().cancelByUniqueName(_nagTask);

    await Workmanager().registerPeriodicTask(
      _nagTask,
      _nagTask,
      frequency: const Duration(minutes: 30),
      existingWorkPolicy: keep ? ExistingPeriodicWorkPolicy.keep : ExistingPeriodicWorkPolicy.replace,
      constraints: Constraints(networkType: NetworkType.connected),
    );
  }

  /// How many half-hour slots there are between the two hours.
  static int get _slotCount => (_nagUntilHour - _nagFromHour) * 2 + 1;

  /// The next occurrence of each slot. Each repeats daily from there, so
  /// one that has already gone past today is scheduled for tomorrow and
  /// then keeps its place.
  static Iterable<tz.TZDateTime> _slots() sync* {
    final now = tz.TZDateTime.now(tz.local);

    for (var index = 0; index < _slotCount; index += 1) {
      final hour = _nagFromHour + index ~/ 2;
      final minute = index.isEven ? 0 : 30;

      final today = tz.TZDateTime(tz.local, now.year, now.month, now.day, hour, minute);
      yield today.isAfter(now) ? today : today.add(const Duration(days: 1));
    }
  }

  static tz.TZDateTime _nextMidnight() {
    final now = tz.TZDateTime.now(tz.local);
    final todayMidnight = tz.TZDateTime(tz.local, now.year, now.month, now.day);
    return todayMidnight.isAfter(now) ? todayMidnight : todayMidnight.add(const Duration(days: 1));
  }
}

/// Runs in its own isolate, so it shares nothing with the app and has to
/// fetch what it needs itself.
@pragma('vm:entry-point')
void reminderTaskDispatcher() {
  Workmanager().executeTask((task, _) async {
    if (task != _nagTask) return true;
    // The session is read from secure storage, a plugin; this makes sure
    // every plugin's Dart side is registered in this isolate too.
    DartPluginRegistrant.ensureInitialized();

    // Both run off the one periodic task rather than two: waking twice as
    // often to ask two questions costs the same battery and twice the
    // scheduling.
    final unfiled = await _remindIfAnythingIsUnfiled();
    final bills = await _tellAboutNewBills();
    await _tellAboutFinishedImport();
    await _warnAboutSavingsPlan();
    await _armSavingsGameReminder();
    return unfiled && bills;
  });
}

Future<bool> _remindIfAnythingIsUnfiled() async {
  final prefs = await SharedPreferences.getInstance();
  if (!(prefs.getBool(_nagEnabledKey) ?? false)) return true;

  final token = await CredentialStore.instance.ownerToken();
  if (token == null) return true;

  final now = DateTime.now().toUtc().add(const Duration(hours: 5, minutes: 30));
  // Quiet until the morning. There is no upper bound because none is
  // needed: at midnight "yesterday" becomes the day before, which nobody
  // is being asked about, so this stops on its own overnight.
  if (now.hour < _nagFromHour) return true;

  try {
    final response = await http.get(
      Uri.parse('$apiBaseUrl/transactions/review'),
      headers: {'Authorization': 'Bearer $token'},
    ).timeout(const Duration(seconds: 10));
    if (response.statusCode != 200) return true;

    final body = jsonDecode(response.body) as Map<String, dynamic>;
    await prefs.setString(_nagLastRunKey, DateTime.now().toIso8601String());

    final count = body['uncategorized'] as int? ?? 0;
    if (count == 0) {
      // Nothing left, so take the last reminder off the shade rather than
      // leaving a stale one sitting there - and with it the rest of the
      // day's slots, which would otherwise keep asking.
      await FlutterLocalNotificationsPlugin().cancel(id: _nagNotificationId);
      for (var index = 0; index < ReminderService._slotCount; index += 1) {
        await FlutterLocalNotificationsPlugin().cancel(id: _nagSlotBaseId + index);
      }
      return true;
    }

    final plugin = FlutterLocalNotificationsPlugin();
    await plugin.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
      ),
    );
    final copy = noteCopy(NoteKind.needNamesCount, await savedNoteVoice(), count: count);
    await plugin.show(
      id: _nagNotificationId,
      title: copy.title,
      body: copy.body,
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          'spendlog-review',
          'Still to categorise',
          channelDescription:
              'Repeats through the day while yesterday still has uncategorised payments.',
          importance: Importance.defaultImportance,
        ),
      ),
    );
  } catch (_) {
    // Offline, or the server is down. Nothing worth waking anyone for.
  }

  return true;
}

/// Tell someone a bill has been read, once.
///
/// A statement is the first moment the app can know what a bill actually
/// is, rather than estimating it from the transactions it happened to see -
/// so it is the moment worth saying so, and saying so once. The ids already
/// announced are remembered, because a reminder that repeats every half
/// hour until the bill is paid is not a reminder, it is a nuisance, and the
/// dashboard already carries it for as long as it is owed.
Future<bool> _tellAboutNewBills() async {
  final prefs = await SharedPreferences.getInstance();
  if (!(prefs.getBool(_billsEnabledKey) ?? false)) return true;

  final token = await CredentialStore.instance.ownerToken();
  if (token == null) return true;

  try {
    final response = await http.get(
      Uri.parse('$apiBaseUrl/statements/bills'),
      headers: {'Authorization': 'Bearer $token'},
    ).timeout(const Duration(seconds: 10));
    if (response.statusCode != 200) return true;

    final bills = (jsonDecode(response.body) as List<dynamic>)
        .cast<Map<String, dynamic>>()
        .where((bill) => bill['isPaid'] != true)
        .toList();

    final seen = prefs.getStringList(_billsSeenKey) ?? <String>[];
    final fresh = bills.where((bill) => !seen.contains(bill['statementId'] as String)).toList();

    // Kept to the bills that still exist, so the list cannot grow for ever
    // and a statement read again is announced again.
    await prefs.setStringList(
      _billsSeenKey,
      bills.map((bill) => bill['statementId'] as String).toList(),
    );

    if (fresh.isEmpty) return true;

    final bill = fresh.first;
    final amount = ((bill['totalDueMinor'] as int? ?? 0) / 100).round();
    final card = bill['cardName'] as String? ?? 'a card';
    final days = bill['daysUntilDue'] as int?;

    final plugin = FlutterLocalNotificationsPlugin();
    await plugin.initialize(
      settings: const InitializationSettings(
        android: AndroidInitializationSettings('@mipmap/ic_launcher'),
      ),
    );
    await plugin.show(
      id: _billNotificationId,
      title: fresh.length == 1
          ? '$card bill: ₹$amount'
          : '${fresh.length} card bills have arrived',
      body: fresh.length == 1
          ? (days == null
              ? 'Read from the statement that just came in.'
              : days < 0
                  ? 'It was due ${days.abs()} days ago.'
                  : days == 0
                      ? 'It is due today.'
                      : 'Due in $days days.')
          : 'Read from the statements that just came in.',
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          'spendlog-bills',
          'Card bills',
          channelDescription: 'Said once, when a statement shows what a bill has come to.',
          importance: Importance.defaultImportance,
        ),
      ),
    );
  } catch (_) {
    // Offline, or the server is down. Nothing worth waking anyone for.
  }

  return true;
}

Future<FlutterLocalNotificationsPlugin> _backgroundPlugin() async {
  final plugin = FlutterLocalNotificationsPlugin();
  await plugin.initialize(
    settings: const InitializationSettings(
      android: AndroidInitializationSettings('@mipmap/ic_launcher'),
    ),
  );
  return plugin;
}

Future<void> _showImportFinished(FlutterLocalNotificationsPlugin plugin, PerkImportJob job) async {
  final String title;
  if (job.status == 'FAILED' || (job.added == 0 && job.failed > 0 && job.duplicates == 0)) {
    title = 'Your screenshots could not be read';
  } else if (job.added == 0) {
    title = 'No new coupons in those screenshots';
  } else {
    title = '${job.added} ${job.added == 1 ? 'coupon' : 'coupons'} ready to review';
  }

  final extra = <String>[
    if (job.duplicates > 0) '${job.duplicates} you already had',
    if (job.failed > 0) '${job.failed} could not be read',
  ];

  await plugin.show(
    id: _couponNotificationId,
    title: title,
    body: extra.isEmpty ? 'Tap to check them over in Perks.' : '${extra.join(', ')}. Tap to open Perks.',
    notificationDetails: const NotificationDetails(
      android: AndroidNotificationDetails(
        'spendlog-coupons',
        'Coupons',
        channelDescription: 'Said when screenshots you sent have been read into coupons.',
        importance: Importance.defaultImportance,
      ),
    ),
    payload: perksPayload,
  );
}

/// The import the app was waiting on, if it finished while the app was
/// closed. Once only: the watch key comes off before anything is shown.
Future<void> _tellAboutFinishedImport() async {
  final prefs = await SharedPreferences.getInstance();
  final jobId = prefs.getString(perkImportWatchKey);
  if (jobId == null) return;

  final token = await CredentialStore.instance.ownerToken();
  if (token == null) return;

  try {
    final response = await http.get(
      Uri.parse('$apiBaseUrl/perks/import/$jobId'),
      headers: {'Authorization': 'Bearer $token'},
    ).timeout(const Duration(seconds: 10));

    // Gone from the server: nothing left to wait for.
    if (response.statusCode == 404) {
      await prefs.remove(perkImportWatchKey);
      return;
    }
    if (response.statusCode != 200) return;

    final job = PerkImportJob.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
    if (job.isRunning) return;

    // The app may have seen it finish since this isolate read the prefs.
    await prefs.reload();
    if (prefs.getString(perkImportWatchKey) != jobId) return;
    await prefs.remove(perkImportWatchKey);

    await _showImportFinished(await _backgroundPlugin(), job);
  } catch (_) {
    // Offline; the next run asks again.
  }
}

/// Say it again while the savings plan is being broken, within the limits
/// in plan_warning_rule.dart.
Future<void> _warnAboutSavingsPlan() async {
  final prefs = await SharedPreferences.getInstance();
  if (!(prefs.getBool(_planEnabledKey) ?? true)) return;

  final token = await CredentialStore.instance.ownerToken();
  if (token == null) return;

  final nowIst = DateTime.now().toUtc().add(const Duration(hours: 5, minutes: 30));
  // Checked before asking the server, so the quiet hours cost nothing.
  if (nowIst.hour < planWarnFromHour || nowIst.hour >= planWarnUntilHour) return;

  final history = PlanWarnHistory(
    lastShownAt: DateTime.tryParse(prefs.getString(_planLastShownKey) ?? ''),
    lastSignature: prefs.getString(_planSignatureKey),
    day: prefs.getString(_planDayKey),
    shownThatDay: prefs.getInt(_planCountKey) ?? 0,
  );

  try {
    final response = await http.get(
      Uri.parse('$apiBaseUrl/ai/plan/warnings'),
      headers: {'Authorization': 'Bearer $token'},
    ).timeout(const Duration(seconds: 15));
    // 409 means no Gemini key; anything but 200 is nothing to say.
    if (response.statusCode != 200) return;

    final body = jsonDecode(response.body) as Map<String, dynamic>;
    final warnings = ((body['warnings'] as List?) ?? const []).cast<Map<String, dynamic>>();
    if (warnings.isEmpty) {
      // Back on track: take an old warning off the shade.
      await (await _backgroundPlugin()).cancel(id: _planNotificationId);
      return;
    }

    final signature = planWarningSignature(warnings);
    if (!shouldWarnAboutPlan(nowIst: nowIst, signature: signature, history: history)) return;

    final message = planWarningMessage(warnings);
    await (await _backgroundPlugin()).show(
      id: _planNotificationId,
      title: message.title,
      body: message.body,
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          'spendlog-plan',
          'Savings plan',
          channelDescription: 'A few times a day at most, while your savings plan is being broken.',
          importance: Importance.defaultImportance,
          styleInformation: BigTextStyleInformation(message.body),
        ),
      ),
    );

    final next = recordPlanWarning(history, nowIst, signature);
    await prefs.setString(_planLastShownKey, next.lastShownAt!.toIso8601String());
    await prefs.setString(_planSignatureKey, signature);
    await prefs.setString(_planDayKey, next.day!);
    await prefs.setInt(_planCountKey, next.shownThatDay);
  } catch (_) {
    // Offline, no plan, no key: nothing worth waking anyone for.
  }
}

/// Whether any savings game's reminder is on.
bool _anyGameReminder(SharedPreferences prefs) =>
    savingsGameKinds.any((kind) => prefs.getBool('$_gameEnabledPrefix$kind') ?? false);

/// When a game's next reminder goes, and what it says; null for none.
///
/// A tile game: the next 9 am IST with its suggestion for that day -
/// today's if it is still before nine, tomorrow's otherwise. A weekly game
/// (the 52-week ladder) only on a week's first day: the server sends
/// tomorrow's suggestion only when tomorrow starts a week, and today's
/// counts only when today does. A game that is finished, left, over or
/// not started, or a day with nothing due, has nothing to say.
///
/// An amount game: 9 am IST on the day its prompt names, if that is still
/// to come.
({tz.TZDateTime at, String title, String body})? gameReminderFor(SavingsGame game, tz.TZDateTime now) {
  if (!game.isRunning) return null;
  final nine = tz.TZDateTime(now.location, now.year, now.month, now.day, gameReminderHour);
  if (!game.isTile) {
    final prompt = game.prompt;
    final day = prompt == null ? null : DateTime.tryParse(prompt.on);
    if (prompt == null || day == null) return null;
    final at = tz.TZDateTime(now.location, day.year, day.month, day.day, gameReminderHour);
    if (!at.isAfter(now)) return null;
    return (at: at, title: prompt.title, body: prompt.body);
  }
  if (game.isComplete) return null;
  final beforeNine = nine.isAfter(now);
  final todayCounts = !game.isWeekly || (game.cycle?.week?.startsToday ?? false);
  final tiles = beforeNine && todayCounts ? game.suggestion : game.tomorrow;
  final at = beforeNine && todayCounts ? nine : nine.add(const Duration(days: 1));
  if (tiles == null || tiles.tiles.isEmpty || tiles.optional) return null;
  final text = gameReminderText(game, tiles);
  return (at: at, title: text.title, body: text.body);
}

Future<void> _armGame(FlutterLocalNotificationsPlugin plugin, SavingsGame game) async {
  final id = _gameNotificationId(game.kind);
  final next = gameReminderFor(game, tz.TZDateTime.now(tz.local));
  if (next == null) {
    await plugin.cancel(id: id);
    return;
  }
  await plugin.zonedSchedule(
    id: id,
    title: next.title,
    body: next.body,
    scheduledDate: next.at,
    notificationDetails: NotificationDetails(
      android: AndroidNotificationDetails(
        'spendlog-savings-game',
        'Savings games',
        channelDescription: 'What your savings games ask you to move into savings, when they ask it.',
        importance: Importance.defaultImportance,
        styleInformation: BigTextStyleInformation(next.body),
      ),
    ),
    androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
  );
}

/// Re-arms the savings games' reminders from the server, so they stay right
/// on days the app is not opened.
Future<void> _armSavingsGameReminder() async {
  final prefs = await SharedPreferences.getInstance();
  final kinds = savingsGameKinds.where((kind) => prefs.getBool('$_gameEnabledPrefix$kind') ?? false).toList();
  if (kinds.isEmpty) return;
  final token = await CredentialStore.instance.ownerToken();
  if (token == null) return;
  try {
    final response = await http.get(
      Uri.parse('$apiBaseUrl/savings-games'),
      headers: {'Authorization': 'Bearer $token'},
    ).timeout(const Duration(seconds: 15));
    if (response.statusCode != 200) return;
    final list = SavingsGamesList.fromJson(jsonDecode(response.body) as Map<String, dynamic>);
    tz_data.initializeTimeZones();
    tz.setLocalLocation(tz.getLocation('Asia/Kolkata'));
    final plugin = await _backgroundPlugin();
    for (final kind in kinds) {
      final game = list.gamesOf(kind).where((game) => game.isRunning && !game.isComplete).firstOrNull;
      if (game == null) {
        await plugin.cancel(id: _gameNotificationId(kind));
      } else {
        await _armGame(plugin, game);
      }
    }
  } catch (_) {
    // Offline: the alarms already armed still go off.
  }
}
