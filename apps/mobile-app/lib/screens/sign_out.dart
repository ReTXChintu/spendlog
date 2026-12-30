import 'package:flutter/material.dart';
import '../services/auth_service.dart';
import '../services/push_service.dart';
import '../services/rewards_service.dart';
import '../services/deals_service.dart';
import 'login_screen.dart';

/// Signs this phone out and goes back to the login screen, from anywhere.
///
/// The menu and the Profile page both offer it, so it lives here rather
/// than in either.
Future<void> signOutAndLeave(BuildContext context) async {
  final navigator = Navigator.of(context);
  // First, while the session can still tell the server to stop waking
  // this phone for kids' refreshes.
  await PushService.instance.unregister();
  await AuthService.instance.signOut();
  // The next person to sign in starts with their own coins, not these.
  RewardsService.instance.clear();
  DealsService.instance.clear();
  navigator.pushAndRemoveUntil(
    MaterialPageRoute(builder: (_) => const LoginScreen()),
    (route) => false,
  );
}

/// Asks first: signing out is one tap from the menu, and easy to hit by
/// mistake on the way to Settings just above it.
Future<void> confirmSignOut(BuildContext context) async {
  final sure = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Log out?'),
      content: const Text(
        "Your transactions stay on the server. Signing back in brings everything back.",
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Stay')),
        FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Log out')),
      ],
    ),
  );
  if (sure == true && context.mounted) await signOutAndLeave(context);
}
