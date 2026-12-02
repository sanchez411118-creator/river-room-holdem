import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;

/** Checks the archive itself, before any host OS can translate its entry names. */
public final class VerifyApkAssets {
    private static void check(boolean valid, String message) throws IOException {
        if (!valid) throw new IOException(message);
    }

    private static void record(Set<String> names, String name) throws IOException {
        check(!name.contains("\\") && !name.startsWith("/") && !name.contains("//")
                && !Arrays.asList(name.split("/")).contains(".."), "Invalid APK entry path: " + name);
        check(names.add(name), "Duplicate APK entry: " + name);
    }

    public static void main(String[] args) throws IOException {
        if (args.length < 1 || args.length > 2) {
            throw new IllegalArgumentException("Usage: java VerifyApkAssets.java game.apk [staged-assets]");
        }
        Path apk = Path.of(args[0]);
        Set<String> local = new HashSet<>();
        try (var stream = new ZipInputStream(Files.newInputStream(apk))) {
            for (ZipEntry entry; (entry = stream.getNextEntry()) != null;) record(local, entry.getName());
        }
        try (var zip = new ZipFile(apk.toFile())) {
            Set<String> central = new HashSet<>();
            for (var entries = zip.entries(); entries.hasMoreElements();) record(central, entries.nextElement().getName());
            check(central.equals(local), "APK local headers and central directory have different path names.");
            for (String name : new String[]{"index.html", "game.js", "room.css", "motion.css", "skins.css",
                    "journal.css", "peerjs.min.js", "original-portraits.txt", "art/CREDITS.txt"}) {
                var entry = zip.getEntry("assets/table/" + name);
                check(entry != null && entry.getSize() > 0, "Missing Android asset: table/" + name);
            }
            if (args.length == 2) {
                Path staged = Path.of(args[1]);
                Set<String> remaining = new HashSet<>();
                for (String name : central) {
                    if (name.startsWith("assets/") && !name.endsWith("/")) remaining.add(name);
                }
                try (var files = Files.walk(staged)) {
                    for (var file : files.filter(Files::isRegularFile).toList()) {
                        String name = "assets/" + staged.relativize(file).toString().replace(File.separatorChar, '/');
                        check(remaining.remove(name), "Missing packaged asset: " + name);
                        try (var input = zip.getInputStream(zip.getEntry(name))) {
                            check(Arrays.equals(Files.readAllBytes(file), input.readAllBytes()), "Asset differs: " + name);
                        }
                    }
                }
                check(remaining.isEmpty(), "Unexpected APK assets: " + remaining);
            }
            System.out.println("Verified exact Android asset paths in " + apk.getFileName());
        }
    }
}
