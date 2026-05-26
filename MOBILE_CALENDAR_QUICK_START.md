# Mobile Calendar - Quick Start Guide

## 🚀 Getting Started

### 1. Install Dependencies
```bash
cd TASK-MANAGEMENT-FOR-PROJECTS-main-main/mobile
npm install
```

### 2. Start the App
```bash
npm start
```

### 3. Choose Your Platform
- Press `a` for Android emulator
- Press `i` for iOS simulator
- Press `w` for web browser

## 📱 What You'll See

### Calendar View
- **Grid Layout**: 2-column layout with day cards
- **Filter Buttons**: TASKS (blue), MEETINGS (green), EVENTS (orange)
- **Day Cards**: Shows day name, date, and events
- **Current Badge**: Blue "CURRENT" badge on today's date
- **Empty State**: ✨ icon with "CLEAR" text for empty days

### Event Cards
Each event shows:
- ⏰ Time (HH:mm format)
- 📋/🗓️/📣 Event type icon
- Event title
- 📍 Location (if available)
- ❤️ Like count (for meetings only)

### Detail Modal
Tap any event to see:
- **Header**: Event type label and title
- **Scheduled**: Date and time
- **Reference**: System ID
- **For Meetings**:
  - Location with 📍 icon
  - Duration with ⌛ icon
  - Agenda (if available)
  - Like button with count
- **For Tasks**:
  - Scope/Description
- **For Events**:
  - Content/Body text

## 🎮 Interactions

### Filter Events
- Tap TASKS, MEETINGS, or EVENTS buttons to toggle visibility
- Active buttons show in color, inactive buttons are muted

### View Event Details
- Tap any event card to open the detail modal
- Scroll in the modal to see all information

### Like a Meeting
- Open a meeting's detail modal
- Tap the like button (❤️) to like/unlike
- Like count updates immediately

### Close Modal
- Tap the close button (✕) in the top right
- Or tap outside the modal (on the backdrop)

## 🔧 Troubleshooting

### App Won't Start
```bash
# Clear cache and reinstall
npm start -- --clear
```

### No Events Showing
- Check that the API server is running
- Verify `/api/meetings` and `/api/bulletin` endpoints are accessible
- Check browser console for error messages

### Like Button Not Working
- Ensure API server is running
- Check network tab in developer tools
- Verify `/api/meetings/{id}` endpoint is accessible

### Styling Issues
- Clear app cache: `npm start -- --clear`
- Restart the app
- Check that all dependencies are installed

## 📊 API Endpoints

The mobile calendar connects to:
- `GET /api/meetings` - Fetch all meetings
- `GET /api/bulletin?type=EVENT` - Fetch events
- `POST /api/meetings/{id}` - Like/unlike meeting

## 🎨 Customization

### Change Colors
Edit the color values in `UserCalendar.tsx` styles:
- Task color: `#3b82f6`
- Meeting color: `#22c55e`
- Event color: `#f59e0b`

### Change Layout
- Grid columns: Modify `width: '47%'` in `dayCard` style
- Card height: Modify `minHeight: 200` in `dayCard` style
- Spacing: Modify `gap: 16` in `gridContainer` style

## 📚 File Structure

```
mobile/
├── src/
│   ├── components/
│   │   └── UserCalendar.tsx (Main calendar component)
│   ├── lib/
│   │   └── api.ts (API client)
│   └── screens/
│       └── ProfileScreen.tsx (Contains calendar)
└── package.json
```

## ✅ Features

- ✅ 2-column grid layout
- ✅ 14-day calendar view
- ✅ Event filtering (Tasks, Meetings, Events)
- ✅ Detail modal with all information
- ✅ Like functionality for meetings
- ✅ Real-time API integration
- ✅ Error handling
- ✅ Loading states
- ✅ Responsive design
- ✅ Dark theme
- ✅ 100% web parity

## 🎯 Next Steps

1. **Test the calendar** in your mobile app
2. **Verify all events** are displaying correctly
3. **Test the like functionality** for meetings
4. **Check the detail modal** for all event types
5. **Verify API connectivity** is working

## 📞 Need Help?

Check the detailed implementation guide:
- `MOBILE_CALENDAR_IMPLEMENTATION.md`

Or review the spec documents:
- `.kiro/specs/mobile-calendar-enhancement/requirements.md`
- `.kiro/specs/mobile-calendar-enhancement/design.md`
- `.kiro/specs/mobile-calendar-enhancement/tasks.md`
