import 'dart:io';
import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:image_picker/image_picker.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

/// Getting a bill onto the phone's side of things: a photo taken there and
/// then, one from the gallery, or a PDF from wherever the invoice was saved.
///
/// Behind one class so the editor never touches a picker directly, and a
/// test can hand it files without a camera ([ReceiptFiles.instance] is
/// swappable).

/// A file picked but not yet sent.
class PickedReceipt {
  final String name;
  final Uint8List bytes;
  final String mimeType;

  const PickedReceipt({required this.name, required this.bytes, required this.mimeType});

  bool get isImage => mimeType.startsWith('image/');
}

/// What the server keeps: 10 MB a file.
const int maxReceiptBytes = 10 * 1024 * 1024;

/// The type a file is by its name, for the ones a bill comes as.
String? receiptTypeFor(String name) {
  final dot = name.lastIndexOf('.');
  final extension = dot < 0 ? '' : name.substring(dot + 1).toLowerCase();
  return switch (extension) {
    'jpg' || 'jpeg' => 'image/jpeg',
    'png' => 'image/png',
    'webp' => 'image/webp',
    'heic' || 'heif' => 'image/heic',
    'pdf' => 'application/pdf',
    _ => null,
  };
}

class ReceiptFiles {
  ReceiptFiles();

  static ReceiptFiles instance = ReceiptFiles();

  final ImagePicker _images = ImagePicker();

  /// Big enough for the small print on a till roll to stay readable,
  /// small enough that a photo is a few hundred kilobytes, not ten MB.
  static const double _maxEdge = 2400;

  Future<PickedReceipt> _fromXFile(XFile file) async {
    final bytes = await file.readAsBytes();
    return PickedReceipt(
      name: file.name.isEmpty ? 'bill.jpg' : file.name,
      bytes: bytes,
      mimeType: receiptTypeFor(file.name) ?? 'image/jpeg',
    );
  }

  /// A photo taken now, of a bill in the hand.
  Future<PickedReceipt?> takePhoto() async {
    final file = await _images.pickImage(
      source: ImageSource.camera,
      maxWidth: _maxEdge,
      maxHeight: _maxEdge,
      imageQuality: 85,
    );
    return file == null ? null : _fromXFile(file);
  }

  /// Photos already on the phone - a screenshot of an order, a bill
  /// photographed earlier.
  Future<List<PickedReceipt>> choosePhotos() async {
    final files = await _images.pickMultiImage(maxWidth: _maxEdge, maxHeight: _maxEdge, imageQuality: 85);
    return [for (final file in files) await _fromXFile(file)];
  }

  /// An invoice as a file: a PDF from an email, or a picture saved
  /// somewhere the gallery doesn't show. Files over the limit are left
  /// out here rather than read into memory first; [tooBig] says how many.
  Future<({List<PickedReceipt> files, int tooBig})> chooseFiles() async {
    final picked = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'],
    );
    final files = <PickedReceipt>[];
    var tooBig = 0;
    for (final file in picked) {
      final size = file.lengthSync() ?? await file.length();
      if (size != null && size > maxReceiptBytes) {
        tooBig++;
        continue;
      }
      final type = receiptTypeFor(file.name);
      if (type == null) continue;
      files.add(PickedReceipt(name: file.name, bytes: await file.readAsBytes(), mimeType: type));
    }
    return (files: files, tooBig: tooBig);
  }

  /// A PDF handed to whatever opens one on this phone. Written to the
  /// cache, not anywhere kept: the copy that matters is the server's.
  Future<bool> openPdf(String id, List<int> bytes) async {
    final directory = await getTemporaryDirectory();
    final file = File('${directory.path}/bill-$id.pdf');
    await file.writeAsBytes(bytes, flush: true);
    final result = await OpenFilex.open(file.path, type: 'application/pdf');
    return result.type == ResultType.done;
  }
}
