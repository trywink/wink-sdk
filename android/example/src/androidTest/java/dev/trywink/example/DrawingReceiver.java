package dev.trywink.example;

import android.graphics.Bitmap;
import dev.trywink.Clip;
import dev.trywink.Conversation;
import dev.trywink.Delivery;
import dev.trywink.DraftStore;
import dev.trywink.InboxEntry;
import dev.trywink.Recordings;
import java.util.Arrays;
import dev.trywink.DraftScope;
import dev.trywink.TextPolicy;
import dev.trywink.Wink;
import java.lang.reflect.Proxy;
import java.util.Collections;
import kotlin.jvm.functions.Function0;

/** Synchronous, in-process receiver for the sample app. No network or pairing. */
final class DrawingReceiver implements AutoCloseable {
    private final Delivery previous = Wink.INSTANCE.getDelivery$wink();
    int sends;
    String text;
    Bitmap image;

    DrawingReceiver() { this(false); }

    DrawingReceiver(boolean asking) {
        DraftScope scope = new DraftScope("drawing-test", asking ? "A" : null, asking ? "question" : null);
        Conversation current = new Conversation("A", "Active question", "");
        InboxEntry question = new InboxEntry("Active question", "Question", false);
        question.setThreadId("A");
        InboxEntry archive = new InboxEntry("Older thread", "Answer B", false);
        archive.setThreadId("B");
        archive.setTranscript(new Conversation("B", "Older thread", ""));
        archive.setResult(InboxEntry.Result.REPLIED);
        if (asking) {
            DraftStore<Bitmap, android.graphics.Path> store = new DraftStore<>();
            store.select(scope);
            store.getCurrent().setText("Saved answer");
            store.getCurrent().setPhoto(Bitmap.createBitmap(3, 5, Bitmap.Config.ARGB_8888));
            store.getCurrent().setMedia(new Recordings(null, new Clip(new byte[]{1, 2}, 1200)));
            if (!Wink.INSTANCE.getDrawings$wink().park(store, "A")) throw new AssertionError();
        }
        Delivery receiver = (Delivery) Proxy.newProxyInstance(Delivery.class.getClassLoader(),
            new Class<?>[]{Delivery.class}, (proxy, method, args) -> {
                switch (method.getName()) {
                    case "getState": return asking ? Delivery.State.ASKING : Delivery.State.READY;
                    case "getDraftScope": return scope;
                    case "getHistory": return asking ? Arrays.asList(question, archive) : Collections.emptyList();
                    case "getConversation": return asking ? current : null;
                    case "getAnswer": return "Question";
                    case "refresh": return null;
                    case "getTextPolicy": return new TextPolicy();
                    case "getConnectionInfo": case "getParallel": case "getChoice": return null;
                    case "getBlockedUntil": return 0L;
                    case "getQuestion": case "getProgress": case "getChangeStatus": return "";
                    case "send":
                        sends++;
                        text = (String) args[0];
                        image = (Bitmap) args[1];
                        ((Function0<?>) args[2]).invoke();
                        return true;
                    default: throw new AssertionError(method.getName());
                }
            });
        Wink.INSTANCE.setDelivery$wink(receiver);
    }

    @Override public void close() {
        Wink.INSTANCE.setDelivery$wink(previous);
    }
}
