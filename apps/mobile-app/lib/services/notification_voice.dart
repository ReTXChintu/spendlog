import 'package:shared_preferences/shared_preferences.dart';

/// How SpendLog's own notifications talk. Three voices and a mix of them:
/// the facts never change, only the tone.
enum NoteVoice {
  mix('A mix', 'A different voice each day'),
  cheeky('Cheeky', 'Light and teasing'),
  hinglish('Hinglish', 'The way friends text'),
  coach('Coach', 'Plain and encouraging');

  const NoteVoice(this.label, this.blurb);
  final String label, blurb;
}

/// What a notification is about.
enum NoteKind {
  /// Midnight: yesterday is over, go and label it.
  dayDone,

  /// Through the day: yesterday still has payments without a category.
  needNames,

  /// The same, when the number is known.
  needNamesCount,

  /// The evening "did anyone in the group pay?".
  otherPaid,

  /// The evening nudge when today has not been checked in.
  streak,
}

typedef NoteCopy = ({String title, String body});

const _key = 'spendlog_note_voice';

/// The voice picked in Settings; a mix until one is.
Future<NoteVoice> savedNoteVoice() async {
  final saved = (await SharedPreferences.getInstance()).getString(_key);
  return NoteVoice.values.firstWhere((v) => v.name == saved, orElse: () => NoteVoice.mix);
}

Future<void> saveNoteVoice(NoteVoice voice) async {
  await (await SharedPreferences.getInstance()).setString(_key, voice.name);
}

const _spoken = [NoteVoice.cheeky, NoteVoice.hinglish, NoteVoice.coach];

/// The voice a mix lands on for a given day and kind: steady through the
/// day, so the same reminder does not change its wording between repeats.
NoteVoice spokenVoice(NoteVoice voice, NoteKind kind, DateTime on) {
  if (voice != NoteVoice.mix) return voice;
  final dayOfYear = on.difference(DateTime(on.year)).inDays;
  return _spoken[(dayOfYear + kind.index) % _spoken.length];
}

/// The words for one notification. [count] is how many payments or days it
/// is about, [name] the group it asks about.
NoteCopy noteCopy(NoteKind kind, NoteVoice voice, {DateTime? on, int count = 0, String name = ''}) {
  final spoken = spokenVoice(voice, kind, on ?? DateTime.now());
  final one = count == 1;
  switch (kind) {
    case NoteKind.dayDone:
      return switch (spoken) {
        NoteVoice.cheeky => (
            title: 'Yesterday called. It wants names.',
            body: 'Give its payments a category before you forget what they were.',
          ),
        NoteVoice.hinglish => (
            title: 'Kal ka hisaab baaki hai',
            body: 'Categories laga do, abhi yaad hai. Baad mein kaun yaad rakhega?',
          ),
        _ => (
            title: 'Yesterday is done',
            body: 'Two minutes now saves guessing later. Name what you spent.',
          ),
      };
    case NoteKind.needNames:
      return switch (spoken) {
        NoteVoice.cheeky => (
            title: 'Some spends are still nameless',
            body: 'They are not going to name themselves. 5 coins each.',
          ),
        NoteVoice.hinglish => (
            title: 'Kuch kharche bina naam ke hain',
            body: 'Ek ek tap. Har ek ke 5 coins.',
          ),
        _ => (
            title: 'Yesterday still needs categories',
            body: 'A minute of tapping, and the day is clean.',
          ),
      };
    case NoteKind.needNamesCount:
      return switch (spoken) {
        NoteVoice.cheeky => (
            title: '$count ${one ? 'spend' : 'spends'} from yesterday ${one ? 'wants' : 'want'} a name',
            body: 'A minute of tapping. 5 coins each, and 30 more for clearing the day.',
          ),
        NoteVoice.hinglish => (
            title: 'Kal ${one ? 'ka' : 'ke'} $count ${one ? 'kharcha' : 'kharche'} naam maang ${one ? 'raha hai' : 'rahe hain'}',
            body: 'Ek minute ka kaam. Har ek ke 5 coins.',
          ),
        _ => (
            title: '$count from yesterday still ${one ? 'needs' : 'need'} a category',
            body: 'Name ${one ? 'it' : 'them'} now and the day is done.',
          ),
      };
    case NoteKind.otherPaid:
      return switch (spoken) {
        NoteVoice.cheeky => (
            title: 'Did anyone in $name pay today?',
            body: 'Add it now, or the split quietly goes wrong.',
          ),
        NoteVoice.hinglish => (
            title: '$name mein aaj kisi ne pay kiya?',
            body: 'Abhi add kar do, warna hisaab gadbad ho jayega.',
          ),
        _ => (
            title: 'Did anyone in $name pay for something today?',
            body: 'Add what they paid now, so the split stays right.',
          ),
      };
    case NoteKind.streak:
      return switch (spoken) {
        NoteVoice.cheeky => (
            title: 'Your streak is sweating',
            body: count > 0 ? 'Day ${count + 1} is one tap away. Do not let it slip.' : 'Start one tonight. It takes one tap.',
          ),
        NoteVoice.hinglish => (
            title: count > 0 ? 'Streak toot jayega' : 'Aaj se streak shuru karein?',
            body: count > 0 ? '$count din ki mehnat hai. Ek tap, bas.' : 'Ek tap, aur 10 coins.',
          ),
        _ => (
            title: count > 0 ? 'Keep your $count-day streak' : 'Check in today',
            body: 'Check in before midnight. It takes one tap and earns 10 coins.',
          ),
      };
  }
}
