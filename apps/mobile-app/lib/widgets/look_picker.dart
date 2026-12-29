import 'package:flutter/material.dart';
import '../services/theme_service.dart';
import '../theme.dart';

/// The three looks side by side, each drawn in its own colours. Tapping one
/// switches the whole app at once and remembers it on this phone.
class LookPicker extends StatelessWidget {
  const LookPicker({super.key});

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: ThemeService.instance,
        builder: (context, _) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            for (final look in DsLook.values) ...[
              if (look != DsLook.values.first) const SizedBox(width: 10),
              Expanded(child: _LookTile(look: look, selected: ThemeService.instance.look == look)),
            ],
          ],
        ),
      );
}

class _LookTile extends StatelessWidget {
  const _LookTile({required this.look, required this.selected});

  final DsLook look;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final c = context.c;
    final p = look.colors;
    return Semantics(
      button: true,
      selected: selected,
      label: '${look.label}, ${look.blurb}',
      child: InkWell(
        borderRadius: BorderRadius.circular(Ds.rXl),
        onTap: () => ThemeService.instance.set(look),
        child: Container(
          constraints: const BoxConstraints(minHeight: 96),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: c.sf,
            borderRadius: BorderRadius.circular(Ds.rXl),
            border: Border.all(color: selected ? c.ac : c.ln, width: 2),
          ),
          child: ExcludeSemantics(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(10),
                  child: SizedBox(
                    height: 34,
                    child: Row(
                      children: [
                        Expanded(child: ColoredBox(color: p.hero, child: const SizedBox.expand())),
                        Expanded(child: ColoredBox(color: p.hi, child: const SizedBox.expand())),
                        Expanded(
                          child: DecoratedBox(
                            decoration: BoxDecoration(color: p.bg, border: Border.all(color: p.ln)),
                            child: const SizedBox.expand(),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                Text(look.label, style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: c.tx)),
                Text(look.blurb, style: TextStyle(fontSize: 11.5, height: 15 / 11.5, color: c.tx3)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
