import 'dart:convert';
import 'package:another_telephony/telephony.dart';
import 'dart:ui' show DartPluginRegistrant;
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:intl/intl.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../config.dart';
import 'api_client.dart';
import 'credential_store.dart';
import 'install_info.dart';

/// The install that last scanned the whole inbox. See
/// [SmsService.backfillDoneOnThisInstall].
const String _backfillDoneKey = 'spendlog_sms_backfill_install';

/// What older builds kept instead: a plain true, whichever phone wrote it.
const String _legacyBackfillDoneKey = 'spendlog_sms_backfill_done';

/// Stands in for the install's stamp where it cannot be read.
const String _unknownInstall = 'unknown';

const String _lastSyncKey = 'spendlog_sms_last_sync';

/// How many bank alerts the phone's last full read found from before the
/// month this account's SpendLog starts, and that month: "count|YYYY-MM".
const String _olderThanLedgerKey = 'spendlog_sms_older_than_ledger';

/// How far back a manual sync looks when it has nothing better to go on.
/// Only reached if the stored timestamp is missing, since the first-run
/// backfill already covers everything older.
const Duration _defaultSyncWindow = Duration(days: 30);

/// What a manual sync did, so Settings can say something specific rather
/// than just "done".
class SmsSyncResult {
  final int scanned;
  final int created;
  final int duplicates;
  final int ignored;

  /// Of the ignored, bank alerts from before the month this account's
  /// SpendLog starts - turned away on purpose, not misread - and that
  /// month, YYYY-MM, when there were any.
  final int beforeLedger;
  final String? ledgerFrom;

  /// Why the mailbox could not be read, when it could not - usually that
  /// Google stopped letting SpendLog in and Gmail needs connecting again.
  /// Null when it was read, or when no mailbox is connected at all.
  final String? mailProblem;

  const SmsSyncResult({
    required this.scanned,
    required this.created,
    required this.duplicates,
    required this.ignored,
    this.beforeLedger = 0,
    this.ledgerFrom,
    this.mailProblem,
  });

  /// Messages that were already known — the normal case when the automatic
  /// capture is working.
  bool get foundNothingNew => created == 0;

  SmsSyncResult operator +(SmsSyncResult other) => SmsSyncResult(
        scanned: scanned + other.scanned,
        created: created + other.created,
        duplicates: duplicates + other.duplicates,
        ignored: ignored + other.ignored,
        beforeLedger: beforeLedger + other.beforeLedger,
        ledgerFrom: other.ledgerFrom ?? ledgerFrom,
        mailProblem: mailProblem ?? other.mailProblem,
      );

  /// Why a read that found bank alerts brought none in, in a sentence:
  /// they are older than where this account starts. Null when none were.
  String? get olderNote => beforeLedger == 0
      ? null
      : '$beforeLedger bank ${beforeLedger == 1 ? 'message is' : 'messages are'} from before '
          '${ledgerMonthLabel(ledgerFrom)}, when your SpendLog starts. Load earlier months in Settings.';
}

/// "December 2026" for "2026-12"; "the month you joined" without one.
String ledgerMonthLabel(String? month) {
  final parts = month?.split('-');
  if (parts == null || parts.length != 2) return 'the month you joined';
  final year = int.tryParse(parts[0]);
  final number = int.tryParse(parts[1]);
  if (year == null || number == null || number < 1 || number > 12) return 'the month you joined';
  return DateFormat('MMMM yyyy').format(DateTime(year, number));
}

String _messageId(SmsMessage message) => '${message.address ?? 'unknown'}-${message.date ?? 0}';

/// Whether there is anything worth sending. An inbox holds plenty that is
/// not a bank alert, and an empty body cannot be parsed into anything.
bool _isSendable(SmsMessage message) => (message.body ?? '').trim().isNotEmpty;

Map<String, dynamic> _toPayload(SmsMessage message) => {
      'rawText': message.body ?? '',
      if (message.address != null) 'sender': message.address,
      // .toUtc() matters: fromMillisecondsSinceEpoch returns a *local*
      // DateTime, and Dart omits the timezone when serialising one, so the
      // server had no way to know what instant was meant.
      'receivedAt': DateTime.fromMillisecondsSinceEpoch(message.date ?? DateTime.now().millisecondsSinceEpoch)
          .toUtc()
          .toIso8601String(),
      'messageId': _messageId(message),
    };

/// Runs in a separate background isolate when a new SMS arrives while the
/// app isn't in the foreground. Posts directly with `http` (rather than
/// going through the app's full ApiClient/widget tree) since this isolate
/// has no access to the running app's state.
@pragma('vm:entry-point')
void backgroundSmsHandler(SmsMessage message) async {
  WidgetsFlutterBinding.ensureInitialized();
  // The session is read from secure storage, a plugin; this makes sure
  // every plugin's Dart side is registered in this isolate too.
  DartPluginRegistrant.ensureInitialized();
  if (!_isSendable(message)) return;

  // The owner's token only: a kid's phone has none, and sends nothing.
  final token = await CredentialStore.instance.ownerToken();
  if (token == null) return;

  try {
    await http.post(
      Uri.parse('$apiBaseUrl/ingestion/sms'),
      headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer $token'},
      body: jsonEncode(_toPayload(message)),
    );
  } catch (_) {
    // Best-effort: a missed background SMS will still be caught by the
    // next foreground backfill scan.
  }
}

class SmsService {
  SmsService._();
  static final SmsService instance = SmsService._();

  final Telephony _telephony = Telephony.instance;

  /// Asks Android whether SMS access is granted right now. Never prompts.
  /// Swapped in tests.
  Future<bool> Function() smsPermissionGranted = () => Permission.sms.isGranted;

  Future<bool> requestPermissions() async => await _telephony.requestPhoneAndSmsPermissions ?? false;

  /// Whether SMS access is granted, for the Settings status pill and before
  /// anything reads the inbox. Asks Android rather than a remembered answer:
  /// a flag in SharedPreferences is restored from a backup onto a phone that
  /// never granted anything, and permissions themselves are not restored.
  /// Checking never shows a system dialog.
  Future<bool> hasPermission() async {
    try {
      return await smsPermissionGranted();
    } catch (_) {
      return false;
    }
  }

  void startListening() {
    _telephony.listenIncomingSms(
      onNewMessage: (SmsMessage message) {
        if (!_isSendable(message)) return;
        ApiClient.instance.post('/ingestion/sms', _toPayload(message)).catchError((_) {
          // Ignore failures here too — same reasoning as the background handler.
          return null;
        });
      },
      onBackgroundMessage: backgroundSmsHandler,
    );
  }

  /// One-time scan of existing inbox history, so transactions from before
  /// the app was installed still show up. Safe to call more than once —
  /// the backend dedupes by messageId, and we also track completion
  /// locally to avoid re-uploading the whole inbox on every app start.
  Future<void> runBackfillIfNeeded() async {
    final prefs = await SharedPreferences.getInstance();
    final install = await InstallInfo.load();
    if (await _backfillDoneOnThisInstall(prefs, install)) return;

    final messages = (await _telephony.getInboxSms(
      columns: [SmsColumn.ADDRESS, SmsColumn.BODY, SmsColumn.DATE],
      sortOrder: [OrderBy(SmsColumn.DATE, sort: Sort.DESC)],
    ))
        .where(_isSendable)
        .toList();

    // Only flagged as done once every batch has landed. It used to be set
    // regardless, so a first run that failed was never retried and the
    // whole history was lost with it.
    final result = await _sendAll(messages);
    await _rememberOlder(prefs, result);

    await prefs.setString(_backfillDoneKey, install.stamp ?? _unknownInstall);
    // The whole inbox has just been covered, so a later manual sync only
    // has to look at what arrives from here on.
    await prefs.setInt(_lastSyncKey, DateTime.now().millisecondsSinceEpoch);
  }

  /// Whether this install has already scanned this phone's inbox.
  ///
  /// Kept per install, as the install's stamp rather than true: the flag is
  /// in SharedPreferences and backed up, and restored onto a new phone a
  /// plain true would skip the scan of an inbox nobody has read yet. The
  /// server dedupes, so the one cost of scanning again is the upload.
  @visibleForTesting
  static Future<bool> backfillDoneOnThisInstall(SharedPreferences prefs, InstallInfo install) =>
      _backfillDoneOnThisInstall(prefs, install);

  static Future<bool> _backfillDoneOnThisInstall(SharedPreferences prefs, InstallInfo install) async {
    final stamp = install.stamp ?? _unknownInstall;
    // The old plain flag. Trusted only when an older build of this same
    // install wrote it, so an update does not upload the whole inbox again.
    if (prefs.getBool(_legacyBackfillDoneKey) == true) {
      await prefs.remove(_legacyBackfillDoneKey);
      if (install.updatedInPlace) {
        await prefs.setString(_backfillDoneKey, stamp);
        return true;
      }
    }
    return prefs.getString(_backfillDoneKey) == stamp;
  }

  /// Scans both at once: the phone's inbox and the connected mailbox.
  ///
  /// They are separate mechanisms — one reads the SIM, the other asks the
  /// server to go to Gmail — but from the outside it is one question:
  /// "have I missed anything?", so the two counts come back added together.
  Future<SmsSyncResult> syncEverything() async {
    var mailCreated = 0;
    var mailScanned = 0;
    String? mailProblem;

    // Email first, and allowed to fail on its own: a mailbox that is not
    // connected must not stop the inbox being read.
    try {
      final response = await ApiClient.instance.post('/ingestion/email/sync');
      for (final result in (response as Map<String, dynamic>)['results'] as List<dynamic>) {
        final counts = result as Map<String, dynamic>;
        mailCreated += counts['created'] as int? ?? 0;
        mailScanned += counts['scanned'] as int? ?? 0;
      }
      final unlinked = ((response)['needsReconnect'] as List<dynamic>? ?? []).map((e) => e.toString()).toList();
      if (unlinked.isNotEmpty) mailProblem = '${unlinked.join(', ')} needs connecting again in Settings.';
    } on ApiException catch (error) {
      // No mailbox connected at all is not a problem worth saying; anything
      // else - above all, Google refusing the saved sign-in - is.
      if (error.statusCode != 404) mailProblem = error.message;
    } catch (_) {
      mailProblem = "Couldn't reach Gmail just now.";
    }

    // Reading the inbox without the permission throws, and that would
    // report the whole sync as failed to someone who only uses email.
    final sms = await hasPermission()
        ? await syncNow()
        : const SmsSyncResult(scanned: 0, created: 0, duplicates: 0, ignored: 0);

    return SmsSyncResult(
      scanned: sms.scanned + mailScanned,
      created: sms.created + mailCreated,
      duplicates: sms.duplicates,
      ignored: sms.ignored,
      beforeLedger: sms.beforeLedger,
      ledgerFrom: sms.ledgerFrom,
      mailProblem: mailProblem,
    );
  }

  /// When the last manual sync finished, for the Settings card.
  Future<DateTime?> lastSyncedAt() async {
    final prefs = await SharedPreferences.getInstance();
    final millis = prefs.getInt(_lastSyncKey);
    return millis == null ? null : DateTime.fromMillisecondsSinceEpoch(millis);
  }

  /// Re-reads recent messages and uploads them, for when the automatic
  /// capture missed something — the phone was off, the app was killed
  /// mid-delivery, or the request failed while offline.
  ///
  /// Only messages since the last sync are read, so this stays quick on a
  /// busy inbox. Re-uploading is harmless anyway: the backend dedupes on
  /// messageId, which is why this can be pressed as often as you like.
  Future<SmsSyncResult> syncNow() async {
    final prefs = await SharedPreferences.getInstance();
    final since = prefs.getInt(_lastSyncKey) ??
        DateTime.now().subtract(_defaultSyncWindow).millisecondsSinceEpoch;

    final messages = await _telephony.getInboxSms(
      columns: [SmsColumn.ADDRESS, SmsColumn.BODY, SmsColumn.DATE],
      // A little overlap rather than an exact boundary, so a message that
      // arrived during the previous sync cannot fall between two windows.
      filter: SmsFilter.where(SmsColumn.DATE)
          .greaterThan((since - const Duration(minutes: 5).inMilliseconds).toString()),
      sortOrder: [OrderBy(SmsColumn.DATE, sort: Sort.DESC)],
    );
    final result = await _sendAll(messages.where(_isSendable).toList());

    // Only recorded on success, so a failed sync re-covers the same window
    // next time instead of skipping past it.
    await prefs.setInt(_lastSyncKey, DateTime.now().millisecondsSinceEpoch);
    return result;
  }

  /// Reads the inbox again from [from] on - once the account's SpendLog has
  /// been moved back to start in an earlier month. Alerts from before the
  /// old start were turned away when this phone first sent them, and were
  /// never kept, so nothing else would ever send them again. The server
  /// drops the ones it already has.
  Future<SmsSyncResult> rescanFrom(DateTime from) async {
    if (!await hasPermission()) {
      return const SmsSyncResult(scanned: 0, created: 0, duplicates: 0, ignored: 0);
    }
    final messages = await _telephony.getInboxSms(
      columns: [SmsColumn.ADDRESS, SmsColumn.BODY, SmsColumn.DATE],
      filter: SmsFilter.where(SmsColumn.DATE).greaterThan((from.millisecondsSinceEpoch - 1).toString()),
      sortOrder: [OrderBy(SmsColumn.DATE, sort: Sort.DESC)],
    );
    final result = await _sendAll(messages.where(_isSendable).toList());
    await _rememberOlder(await SharedPreferences.getInstance(), result);
    return result;
  }

  /// Sends messages to the server in batches, and adds up what it said.
  Future<SmsSyncResult> _sendAll(List<SmsMessage> messages) async {
    var total = const SmsSyncResult(scanned: 0, created: 0, duplicates: 0, ignored: 0);
    const batchSize = 100;
    for (var i = 0; i < messages.length; i += batchSize) {
      final end = i + batchSize > messages.length ? messages.length : i + batchSize;
      total = total + await _postBatch(messages.sublist(i, end));
    }
    return total;
  }

  /// Keeps what a full read found too old to bring in, for the empty
  /// transactions screen to explain itself with.
  Future<void> _rememberOlder(SharedPreferences prefs, SmsSyncResult result) async {
    if (result.beforeLedger > 0) {
      await prefs.setString(_olderThanLedgerKey, '${result.beforeLedger}|${result.ledgerFrom ?? ''}');
    } else {
      await prefs.remove(_olderThanLedgerKey);
    }
  }

  /// What the phone's last full read found too old to bring in: how many
  /// bank alerts, from before which month. Null when there were none.
  Future<({int count, String? month})?> olderThanLedger() async {
    final prefs = await SharedPreferences.getInstance();
    final parts = prefs.getString(_olderThanLedgerKey)?.split('|');
    final count = int.tryParse(parts?.first ?? '');
    if (count == null || count <= 0) return null;
    return (count: count, month: parts!.length > 1 && parts[1].isNotEmpty ? parts[1] : null);
  }

  Future<SmsSyncResult> _postBatch(List<SmsMessage> batch) async {
    if (batch.isEmpty) {
      return const SmsSyncResult(scanned: 0, created: 0, duplicates: 0, ignored: 0);
    }

    final payload = batch.map(_toPayload).toList();
    // The generic ApiClient.post only accepts a Map body; batch ingestion
    // needs a raw JSON array, so this hits the endpoint directly.
    final token = await ApiClient.getToken();
    final res = await http.post(
      Uri.parse('$apiBaseUrl/ingestion/sms/batch'),
      headers: {
        'Content-Type': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token',
      },
      body: jsonEncode(payload),
    );

    if (res.statusCode >= 400) {
      throw Exception('The server rejected the batch (${res.statusCode}).');
    }

    final body = jsonDecode(res.body) as Map<String, dynamic>;
    return SmsSyncResult(
      scanned: batch.length,
      created: body['created'] as int? ?? 0,
      duplicates: body['duplicates'] as int? ?? 0,
      ignored: body['ignored'] as int? ?? 0,
      beforeLedger: body['beforeLedger'] as int? ?? 0,
      ledgerFrom: body['ledgerFrom'] as String?,
    );
  }
}
