import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../theme.dart';

/// Remembers which look the user picked and tells the app to rebuild.
///
/// There are three looks: Pop (the default), Night and Clean. Before the
/// Dec 2026 redesign this held light / dark / system; someone who had pinned
/// dark then gets Night now, and everyone else starts on Pop.
class ThemeService extends ChangeNotifier {
  ThemeService._();
  static final ThemeService instance = ThemeService._();

  static const _key = 'spendlog_look';
  static const _oldKey = 'spendlog_theme_mode';

  DsLook _look = DsLook.pop;
  DsLook get look => _look;

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    _look = _parse(prefs.getString(_key), prefs.getString(_oldKey));
    notifyListeners();
  }

  Future<void> set(DsLook look) async {
    _look = look;
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, look.name);
  }

  /// Advances Pop → Night → Clean.
  Future<void> cycle() async {
    await set(DsLook.values[(_look.index + 1) % DsLook.values.length]);
  }

  static DsLook _parse(String? value, String? oldMode) {
    for (final look in DsLook.values) {
      if (look.name == value) return look;
    }
    return oldMode == 'dark' ? DsLook.night : DsLook.pop;
  }

  String get label => _look.label;

  IconData get icon => _look == DsLook.night ? Icons.dark_mode_outlined : Icons.light_mode_outlined;
}
