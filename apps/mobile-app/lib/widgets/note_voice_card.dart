import 'package:flutter/material.dart';
import '../services/notification_voice.dart';
import '../services/rewards_service.dart';
import 'ds/ds.dart';

/// Picks the voice SpendLog's reminders speak in, with a sample of how it
/// sounds. The facts in a reminder are the same in every voice.
class NoteVoiceCard extends StatefulWidget {
  const NoteVoiceCard({super.key});

  @override
  State<NoteVoiceCard> createState() => _NoteVoiceCardState();
}

class _NoteVoiceCardState extends State<NoteVoiceCard> {
  NoteVoice _voice = NoteVoice.mix;

  @override
  void initState() {
    super.initState();
    savedNoteVoice().then((voice) {
      if (mounted) setState(() => _voice = voice);
    });
  }

  Future<void> _pick(NoteVoice voice) async {
    setState(() => _voice = voice);
    await saveNoteVoice(voice);
    await RewardsService.instance.syncVoice();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final sample = noteCopy(NoteKind.needNamesCount, _voice, count: 3);
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          DsSectionHeader('Voice', meta: _voice.blurb),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final voice in NoteVoice.values)
                DsChip(label: voice.label, selected: _voice == voice, onTap: () => _pick(voice)),
            ],
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(color: c.sunk, borderRadius: BorderRadius.circular(Ds.rLg)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Sounds like', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.tx3)),
                const SizedBox(height: 2),
                Text(sample.title, style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx)),
                Text(sample.body, style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2)),
              ],
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'Used for the reminders this phone schedules. A change shows from the next reminder.',
            style: TextStyle(fontSize: 12.5, height: 17 / 12.5, color: c.tx3),
          ),
        ],
      ),
    );
  }
}

/// The switch for spend pings: one evening note when a shop has been paid
/// four or more times in a week. Sent by the server, so it is kept there.
class SpendPingsCard extends StatelessWidget {
  const SpendPingsCard({super.key});

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return AnimatedBuilder(
      animation: RewardsService.instance,
      builder: (context, _) {
        final rewards = RewardsService.instance.value;
        return DsCard(
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Spend pings',
                      style: TextStyle(fontSize: 15, height: 20 / 15, fontWeight: FontWeight.w700, color: c.tx),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      'One note in the evening when a shop reaches four payments in a week. It says the count and '
                      'the total, and nothing more.',
                      style: TextStyle(fontSize: 13, height: 18 / 13, color: c.tx2),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Switch(
                value: rewards?.spendPings ?? true,
                onChanged: rewards == null
                    ? null
                    : (on) async {
                        final messenger = ScaffoldMessenger.of(context);
                        if (!await RewardsService.instance.setSpendPings(on)) {
                          messenger.showSnackBar(const SnackBar(content: Text("Couldn't save that. Try again.")));
                        }
                      },
              ),
            ],
          ),
        );
      },
    );
  }
}
