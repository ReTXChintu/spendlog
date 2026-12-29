import 'package:flutter/material.dart';
import '../widgets/ds/ds.dart';
import 'family_screen.dart';
import 'groups_screen.dart';
import 'people_screen.dart';

/// The three parts of Circle, in the order they are offered.
enum CirclePart { family, groups, people }

/// Everyone your money touches, in one tab: the family you spend on, the
/// groups you split with, and the people who owe you or are owed.
///
/// Each part is the screen it always was, without a bar of its own. All
/// three stay built, so switching keeps your place in each.
class CircleScreen extends StatefulWidget {
  const CircleScreen({super.key, this.initial = CirclePart.groups});

  final CirclePart initial;

  @override
  State<CircleScreen> createState() => CircleScreenState();
}

class CircleScreenState extends State<CircleScreen> {
  late CirclePart _part = widget.initial;

  /// Opens one part from outside, such as a dashboard tile.
  void show(CirclePart part) => setState(() => _part = part);

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    return ColoredBox(
      color: c.bg,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Ds.pagePadPhone, 12, Ds.pagePadPhone, 4),
            child: DsSegmented<CirclePart>(
              height: 40,
              segments: const [
                (CirclePart.family, 'Family'),
                (CirclePart.groups, 'Groups'),
                (CirclePart.people, 'People'),
              ],
              selected: _part,
              onChanged: (part) => setState(() => _part = part),
            ),
          ),
          Expanded(
            child: IndexedStack(
              index: _part.index,
              children: const [
                FamilyScreen(embedded: true),
                GroupsScreen(),
                PeopleScreen(embedded: true),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
