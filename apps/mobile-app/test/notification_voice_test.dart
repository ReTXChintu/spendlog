import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:spendlog/services/notification_voice.dart';

/// Reminders say the same thing in every voice; only the tone changes.
void main() {
  test('each voice has its own words, and the count agrees with them', () {
    final coach = noteCopy(NoteKind.needNamesCount, NoteVoice.coach, count: 1);
    expect(coach.title, '1 from yesterday still needs a category');
    expect(coach.body, 'Name it now and the day is done.');
    expect(noteCopy(NoteKind.needNamesCount, NoteVoice.coach, count: 3).title, '3 from yesterday still need a category');
    expect(noteCopy(NoteKind.needNamesCount, NoteVoice.cheeky, count: 3).title, '3 spends from yesterday want a name');
    expect(noteCopy(NoteKind.needNamesCount, NoteVoice.hinglish, count: 1).title, 'Kal ka 1 kharcha naam maang raha hai');
    expect(noteCopy(NoteKind.otherPaid, NoteVoice.coach, name: 'Flatmates').title, 'Did anyone in Flatmates pay for something today?');
    expect(noteCopy(NoteKind.streak, NoteVoice.coach, count: 12).title, 'Keep your 12-day streak');
    expect(noteCopy(NoteKind.streak, NoteVoice.coach).title, 'Check in today');
    // Every kind has words in every voice.
    for (final kind in NoteKind.values) {
      for (final voice in NoteVoice.values) {
        final copy = noteCopy(kind, voice, count: 2, name: 'Goa trip', on: DateTime(2026, 12, 30));
        expect(copy.title, isNotEmpty, reason: '$kind $voice');
        expect(copy.body, isNotEmpty, reason: '$kind $voice');
      }
    }
  });

  test('a mix keeps one voice through a day and changes it across days', () {
    final day = DateTime(2026, 6, 10, 9);
    final later = DateTime(2026, 6, 10, 21);
    expect(spokenVoice(NoteVoice.mix, NoteKind.needNames, day), spokenVoice(NoteVoice.mix, NoteKind.needNames, later));
    final voices = {
      for (var i = 0; i < 3; i++) spokenVoice(NoteVoice.mix, NoteKind.needNames, day.add(Duration(days: i))),
    };
    expect(voices.length, 3);
    expect(spokenVoice(NoteVoice.coach, NoteKind.needNames, day), NoteVoice.coach);
  });

  test('the choice is remembered, and a mix is the start', () async {
    SharedPreferences.setMockInitialValues({});
    expect(await savedNoteVoice(), NoteVoice.mix);
    await saveNoteVoice(NoteVoice.hinglish);
    expect(await savedNoteVoice(), NoteVoice.hinglish);
  });
}
