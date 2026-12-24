package io.requital.shell;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Woken by Google for each alert, with the app open, in the background or closed. */
public class AlertService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Alerts.received(this, message.getData());
    }
}
