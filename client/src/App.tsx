import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LearnerProvider } from './context/LearnerContext';
import { HomePage } from './pages/HomePage';
import { CoursePage } from './pages/CoursePage';
import { ReaderPage } from './pages/ReaderPage';
import { SocraticReviewPage } from './pages/SocraticReviewPage';
import { ChapterReviewPage } from './pages/ChapterReviewPage';
import { ParentDashboardPage } from './pages/ParentDashboardPage';

export function App() {
  return (
    <LearnerProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/course" element={<CoursePage />} />
          <Route path="/chapter/:chapterId/read" element={<ReaderPage />} />
          <Route path="/chapter/:chapterId/read/:chunkId" element={<ReaderPage />} />
          <Route path="/chapter/:chapterId/chapter-review" element={<ChapterReviewPage />} />
          <Route path="/review/:sessionId" element={<SocraticReviewPage />} />
          <Route path="/parent" element={<ParentDashboardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </LearnerProvider>
  );
}
